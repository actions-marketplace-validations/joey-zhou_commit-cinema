import type {
  AttributedCommit,
  AttributionResult,
  AttributionSummary,
  DailyAttributionPoint,
  RawCommit,
} from "../types.js";

interface AiToolMatcher {
  tool: string;
  emailRe: RegExp;
  /** Matched against author/committer/trailer display name only (never free-form commit text). */
  nameRe: RegExp;
  /** Explicit generation signature in subject/body (e.g. "Generated with Claude Code"). */
  signatureRe?: RegExp;
}

const AI_TOOL_MATCHERS: readonly AiToolMatcher[] = [
  {
    tool: "Claude",
    // Only match explicit agent/noreply addresses so human @anthropic.com employees stay "human".
    emailRe: /(?:^(?:noreply|claude(?:[-._]code)?|bot)@anthropic\.com$|^(?:noreply|claude)@claude\.ai$|\bclaude(?:[-._]code)?@)/i,
    // Anchor strict Claude agent names so human names like "Claude Dupont" do not false-positive.
    nameRe: /^(?:claude(?:\s+(?:code|ai|bot|agent|opus|sonnet|haiku|\d[\w.-]*))?|claude[-_](?:code|bot|agent)|claude\[bot\]|anthropic\s+claude)$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?claude(?:\s+code)?\]?/i,
  },
  {
    tool: "Codex",
    emailRe: /(?:^(?:noreply|codex|openai[-._]?codex|bot)@openai\.com$|\bcodex@|chatgpt-codex-connector)/i,
    nameRe: /^(?:(?:openai\s+)?codex(?:\s+(?:cli|agent|ai))?|openai-codex|codex\[bot\]|chatgpt-codex-connector\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?(?:openai\s+)?codex\]?/i,
  },
  {
    tool: "Cursor",
    emailRe: /(?:^(?:noreply|cursor(?:[-._]?agent)?|bot)@cursor\.(?:com|sh)$|\bcursor[-_]?agent@)/i,
    nameRe: /^(?:cursor(?:\s+(?:agent|ai|composer|bot))?|cursoragent|cursor\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?cursor(?:\s+agent)?\]?/i,
  },
  {
    tool: "Copilot",
    emailRe: /(?:copilot@github\.com|\b(?:\d+\+)?copilot(?:-swe-agent)?@users\.noreply\.github\.com)/i,
    nameRe: /^(?:(?:github\s+)?copilot(?:\s+(?:swe|workspace|coding|agent))?|copilot-swe-agent(?:\[bot\])?|copilot\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?(?:github\s+)?copilot\]?/i,
  },
  {
    tool: "OpenCode",
    emailRe: /(?:^(?:noreply|agent|opencode|bot)@opencode\.ai$|\bopencode@)/i,
    nameRe: /^(?:opencode(?:\s+(?:ai|cli|agent))?|opencode\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?opencode\]?/i,
  },
  {
    tool: "Gemini",
    emailRe: /(?:gemini(?:[-_](?:cli|code-assist))?@|^(?:noreply|gemini|bot)@gemini\.google\.com$|google-labs-jules|jules@google\.com)/i,
    nameRe: /^(?:gemini(?:\s+(?:code\s*assist|cli|ai|pro|flash|\d[\w.-]*))?|gemini-code-assist(?:\[bot\])?|google-labs-jules(?:\[bot\])?|jules(?:\[bot\])?)$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?gemini(?:\s+(?:cli|code\s*assist))?\]?/i,
  },
  {
    tool: "Devin",
    emailRe: /(?:^(?:noreply|devin|bot)@(?:devin|cognition)\.ai$|devin-ai-integration)/i,
    // Avoid matching human authors named "Devin Smith".
    nameRe: /^(?:devin(?:\s+ai)?|devin-ai-integration(?:\[bot\])?|devin\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?devin(?:\s+ai)?\]?/i,
  },
  {
    tool: "Aider",
    emailRe: /(?:^(?:noreply|aider|bot)@aider\.chat$|\baider@)/i,
    nameRe: /^(?:aider(?:\s*\([^)]+\)|\s+ai)?|aider\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?aider\]?/i,
  },
  {
    tool: "Windsurf",
    emailRe: /(?:^(?:noreply|windsurf|cascade|codeium|bot)@(?:codeium\.com|windsurf\.(?:ai|com))$|\b(?:windsurf|cascade)@)/i,
    nameRe: /^(?:windsurf(?:\s+(?:cascade|ai|agent))?|codeium(?:\s+ai)?|windsurf\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?(?:windsurf|codeium)\]?/i,
  },
  {
    tool: "Antigravity",
    emailRe: /\bantigravity@/i,
    nameRe: /^(?:antigravity(?:\s+ai)?|antigravity\[bot\])$/i,
    signatureRe: /\bgenerated\s+(?:with|by)\s+\[?antigravity\]?/i,
  },
  {
    tool: "Droid",
    emailRe: /(?:^(?:noreply|droid|factory[-._]?droid|bot)@factory\.ai$|factory-droid)/i,
    nameRe: /^(?:factory-droid(?:\[bot\])?|droid(?:\[bot\])?)$/i,
  },
  {
    tool: "Amp",
    emailRe: /(?:^(?:noreply|amp|bot)@ampcode\.com$|\bamp@sourcegraph\.com$)/i,
    nameRe: /^(?:amp(?:\s+agent)?|amp\[bot\])$/i,
  },
  {
    tool: "Cline",
    emailRe: /(?:\bcline@|\broo[-_]?code@)/i,
    nameRe: /^(?:cline(?:\s+ai)?|roo\s*code)$/i,
  },
];

const CO_AUTHOR_TRAILER_KEYS = new Set([
  "co-authored-by",
  "authored-by",
  "committed-by",
  "signed-off-by",
]);

const EXPLICIT_AI_TRAILER_KEYS = new Set([
  "generated-by",
  "made-with",
  "made-by",
  "created-with",
  "created-by",
  "assisted-by",
  "ai-assisted-by",
  "ai-tool",
  "ai-model",
  "agent",
  "tool",
]);

export interface AttributionOptions {
  customPatterns?: Array<string | RegExp>;
}

export function compileCustomPatterns(patterns?: Array<string | RegExp>): RegExp[] {
  if (!patterns || patterns.length === 0) return [];
  return patterns.map((p) => {
    if (p instanceof RegExp) {
      // Strip stateful flags (g/y) so .test() stays deterministic across commits.
      const flags = p.flags.replace(/[gy]/g, "");
      return new RegExp(p.source, flags);
    }
    try {
      return new RegExp(p, "i");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid --ai-pattern regex "${p}": ${msg}`);
    }
  });
}

function parseNameEmail(value: string): { name: string; email: string } {
  const angleMatch = /^(.*?)<([^>]+)>/.exec(value);
  if (angleMatch) {
    return {
      name: angleMatch[1].trim(),
      email: angleMatch[2].trim(),
    };
  }
  const trimmed = value.trim();
  if (trimmed.includes("@") && !trimmed.includes(" ")) {
    return { name: "", email: trimmed };
  }
  return { name: trimmed, email: "" };
}

function matchIdentity(name: string, email: string): string | undefined {
  const cleanName = name.trim();
  const cleanEmail = email.trim();

  for (const matcher of AI_TOOL_MATCHERS) {
    if (cleanEmail && matcher.emailRe.test(cleanEmail)) {
      return matcher.tool;
    }
    if (cleanName && matcher.nameRe.test(cleanName)) {
      return matcher.tool;
    }
  }
  return undefined;
}

function matchExplicitTrailerValue(value: string): string | undefined {
  const parsed = parseNameEmail(value);
  const direct = matchIdentity(parsed.name, parsed.email);
  if (direct) return direct;

  // For trailers like "Generated-By: Claude Code (Sonnet 4.5)", match tool name token inside value.
  for (const matcher of AI_TOOL_MATCHERS) {
    if (matcher.emailRe.test(value)) return matcher.tool;
    const tokenRe = new RegExp(`\\b${matcher.tool}\\b`, "i");
    if (tokenRe.test(value)) return matcher.tool;
  }
  return undefined;
}

function matchCustom(patterns: readonly RegExp[], text: string): boolean {
  if (!text) return false;
  for (const re of patterns) {
    if (re.test(text)) return true;
  }
  return false;
}

/**
 * Classify a single Git commit into `human`, `ai-assisted`, or `ai-autonomous`.
 */
export function classifyCommit(
  commit: RawCommit,
  compiledPatterns: readonly RegExp[] = [],
): AttributionResult {
  // 1. Primary author is an AI agent -> autonomous AI commit.
  const authorTool = matchIdentity(commit.authorName, commit.authorEmail);
  if (authorTool) {
    return { kind: "ai-autonomous", aiTool: authorTool, matchedBy: "author" };
  }

  const authorText = `${commit.authorName} <${commit.authorEmail}>`;
  if (compiledPatterns.length > 0 && matchCustom(compiledPatterns, authorText)) {
    return { kind: "ai-autonomous", aiTool: "Custom", matchedBy: "pattern:author" };
  }

  // 2. Check trailers (Co-Authored-By, Generated-By, Assisted-By, etc.) -> AI-assisted commit.
  for (const trailer of commit.trailers) {
    const keyLower = trailer.key.toLowerCase();
    if (CO_AUTHOR_TRAILER_KEYS.has(keyLower)) {
      const parsed = parseNameEmail(trailer.value);
      const tool = matchIdentity(parsed.name, parsed.email);
      if (tool) {
        return {
          kind: "ai-assisted",
          aiTool: tool,
          matchedBy: `trailer:${trailer.key}`,
        };
      }
    } else if (EXPLICIT_AI_TRAILER_KEYS.has(keyLower)) {
      const tool = matchExplicitTrailerValue(trailer.value);
      if (tool) {
        return {
          kind: "ai-assisted",
          aiTool: tool,
          matchedBy: `trailer:${trailer.key}`,
        };
      }
      if (keyLower === "ai-assisted-by" || keyLower === "ai-tool" || keyLower === "ai-model") {
        return {
          kind: "ai-assisted",
          aiTool: trailer.value.split(/[\s(<]/)[0] || "AI",
          matchedBy: `trailer:${trailer.key}`,
        };
      }
    }

    if (
      compiledPatterns.length > 0 &&
      matchCustom(compiledPatterns, `${trailer.key}: ${trailer.value}`)
    ) {
      return {
        kind: "ai-assisted",
        aiTool: "Custom",
        matchedBy: `pattern:trailer:${trailer.key}`,
      };
    }
  }

  // 3. Committer is an AI agent while author is human -> AI-assisted commit.
  const committerTool = matchIdentity(commit.committerName, commit.committerEmail);
  if (committerTool) {
    return { kind: "ai-assisted", aiTool: committerTool, matchedBy: "committer" };
  }

  const committerText = `${commit.committerName} <${commit.committerEmail}>`;
  if (compiledPatterns.length > 0 && matchCustom(compiledPatterns, committerText)) {
    return { kind: "ai-assisted", aiTool: "Custom", matchedBy: "pattern:committer" };
  }

  // 4. Explicit generation signature phrases in commit message (strictly phrased to avoid false positives).
  const messageText = commit.body ? `${commit.subject}\n${commit.body}` : commit.subject;
  if (messageText) {
    for (const matcher of AI_TOOL_MATCHERS) {
      if (matcher.signatureRe && matcher.signatureRe.test(messageText)) {
        return { kind: "ai-assisted", aiTool: matcher.tool, matchedBy: "signature" };
      }
    }
    if (compiledPatterns.length > 0 && matchCustom(compiledPatterns, messageText)) {
      return { kind: "ai-assisted", aiTool: "Custom", matchedBy: "pattern:message" };
    }
  }

  return { kind: "human" };
}

function toUtcDateString(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function attributeCommits(
  commits: readonly RawCommit[],
  options: AttributionOptions = {},
): { commits: AttributedCommit[]; summary: AttributionSummary } {
  const compiledPatterns = compileCustomPatterns(options.customPatterns);
  const attributed: AttributedCommit[] = new Array(commits.length);

  let humanCommits = 0;
  let aiAssistedCommits = 0;
  let aiAutonomousCommits = 0;
  const byTool: Record<string, number> = {};
  const dailyBuckets = new Map<string, { human: number; ai: number }>();

  for (let i = 0; i < commits.length; i++) {
    const commit = commits[i];
    const attribution = classifyCommit(commit, compiledPatterns);
    attributed[i] = { ...commit, attribution };

    const dayKey = toUtcDateString(commit.timestamp);
    let bucket = dailyBuckets.get(dayKey);
    if (!bucket) {
      bucket = { human: 0, ai: 0 };
      dailyBuckets.set(dayKey, bucket);
    }

    if (attribution.kind === "human") {
      humanCommits++;
      bucket.human++;
    } else {
      if (attribution.kind === "ai-assisted") {
        aiAssistedCommits++;
      } else {
        aiAutonomousCommits++;
      }
      bucket.ai++;
      const toolName = attribution.aiTool ?? "AI";
      byTool[toolName] = (byTool[toolName] ?? 0) + 1;
    }
  }

  // Sort dates lexicographically so out-of-order rebase timestamps never produce duplicate/unsorted days.
  const sortedDates = Array.from(dailyBuckets.keys()).sort();
  const dailyCurve: DailyAttributionPoint[] = [];
  let cumulativeHuman = 0;
  let cumulativeAi = 0;

  for (const date of sortedDates) {
    const bucket = dailyBuckets.get(date)!;
    cumulativeHuman += bucket.human;
    cumulativeAi += bucket.ai;
    const totalSoFar = cumulativeHuman + cumulativeAi;
    dailyCurve.push({
      date,
      humanCommits: bucket.human,
      aiCommits: bucket.ai,
      cumulativeHuman,
      cumulativeAi,
      cumulativeAiRatio: totalSoFar > 0 ? Number((cumulativeAi / totalSoFar).toFixed(4)) : 0,
    });
  }

  const totalCommits = commits.length;
  const aiCommits = aiAssistedCommits + aiAutonomousCommits;

  return {
    commits: attributed,
    summary: {
      totalCommits,
      humanCommits,
      aiAssistedCommits,
      aiAutonomousCommits,
      aiCommits,
      aiRatio: totalCommits > 0 ? Number((aiCommits / totalCommits).toFixed(4)) : 0,
      byTool,
      dailyCurve,
    },
  };
}
