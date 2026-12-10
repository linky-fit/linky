#!/usr/bin/env bun
/**
 * Scores test files across the workspace for low-value signals so purges and
 * audits start from concrete evidence instead of guesswork.
 *
 * Usage:
 *   bun scripts/audit-tests.ts
 *   bun scripts/audit-tests.ts --workspace apps/linky --min-score 4
 *   bun scripts/audit-tests.ts --summary
 *   bun scripts/audit-tests.ts --json
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

interface FileReport {
  readonly path: string;
  readonly workspace: string;
  readonly kind: "unit" | "integration" | "e2e";
  readonly lines: number;
  readonly tests: number;
  readonly score: number;
  readonly signals: readonly string[];
  readonly metrics: {
    readonly viMocks: number;
    readonly calledAsserts: number;
    readonly totalExpects: number;
    readonly domQueries: number;
    readonly timers: number;
    readonly invariantHits: number;
  };
}

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  ".expo",
  "build",
  ".next",
  "coverage",
  "test-results",
  "playwright-report",
]);

const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx)$/;

const INVARIANT_RE =
  /\b(?:proof|mint|melt|swap|nut18|nut-18|creq[ab]?|lease|lock|double.?spend|seed|mnemonic|slip39|bip39|redact|secret|ssrf|csp|encrypt|decrypt|nip44|nip59|shard|tombstone|migrat|converg|quota|signature|hmac|hkdf|bysquare|spayd|dst|overdue|dedup|idempoten)\b/gi;

function collectTestFiles(rootDir: string): string[] {
  const found: string[] = [];

  function walk(dir: string): void {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (TEST_FILE_RE.test(entry)) {
        found.push(full);
      }
    }
  }

  for (const top of ["apps", "packages"]) {
    const dir = join(rootDir, top);
    try {
      if (statSync(dir).isDirectory()) walk(dir);
    } catch {
      // Directory missing in partial checkout.
    }
  }

  return found.sort();
}

function countMatches(text: string, re: RegExp): number {
  return text.match(re)?.length ?? 0;
}

function classifyKind(relPath: string): "unit" | "integration" | "e2e" {
  if (
    relPath.includes("/e2e/") ||
    relPath.endsWith(".spec.ts") ||
    relPath.endsWith(".spec.tsx")
  ) {
    return "e2e";
  }
  if (relPath.includes("/tests/integration/")) {
    return "integration";
  }
  return "unit";
}

function analyzeFile(rootDir: string, fullPath: string): FileReport {
  const relPath = relative(rootDir, fullPath).split("\\").join("/");
  const parts = relPath.split("/");
  const workspace = parts.slice(0, 2).join("/");
  const kind = classifyKind(relPath);
  const text = readFileSync(fullPath, "utf8");
  const lines = text.split("\n").length;
  const tests = countMatches(
    text,
    /^\s*(?:it|test)(?:\.(?:each|for|concurrent))?\s*\(/gm,
  );
  const viMocks = countMatches(text, /\b(?:vi\.mock|mock\.module)\s*\(/g);
  const calledAsserts = countMatches(text, /\.toHaveBeenCalled/g);
  const totalExpects = countMatches(text, /\bexpect\s*\(/g);
  const domQueries = countMatches(
    text,
    /\b(?:getBy|queryBy|findBy|getAllBy|render\(|fireEvent|userEvent|screen\.)/g,
  );
  const timers = countMatches(
    text,
    /\b(?:useFakeTimers|advanceTimers|setTimeout|sleep\(|waitForTimeout|vi\.waitFor)/g,
  );
  const inspectorRefs = countMatches(
    text,
    /\b(?:inspector|emitInspector|recordInspector)\b/gi,
  );
  const hasSecretGuard = /\b(?:redact|secret|mnemonic|seed|nsec)\b/i.test(text);
  const invariantHits = countMatches(text, INVARIANT_RE);

  let score = 0;
  const signals: string[] = [];

  if (relPath.endsWith(".tsx")) {
    score += 3;
    signals.push("tsx-render");
  }
  if (viMocks >= 3) {
    score += 4;
    signals.push(`heavy-mocks(${viMocks})`);
  } else if (viMocks >= 1) {
    score += 2;
    signals.push(`mocks(${viMocks})`);
  }
  if (
    totalExpects > 0 &&
    calledAsserts >= 3 &&
    calledAsserts / totalExpects >= 0.35
  ) {
    score += 4;
    signals.push(`mock-calls(${calledAsserts}/${totalExpects})`);
  }
  if (domQueries >= 5 && kind === "unit") {
    score += 3;
    signals.push(`dom(${domQueries})`);
  }
  if (timers >= 2) {
    score += 2;
    signals.push(`timers(${timers})`);
  }
  if (inspectorRefs >= 2 && !hasSecretGuard) {
    score += 3;
    signals.push("inspector-payload");
  }
  if (kind === "e2e" && tests >= 3) {
    score += 3;
    signals.push(`e2e-multi-boot(${tests})`);
  }
  if (relPath.includes("/e2e/expo/")) {
    score += 4;
    signals.push("expo-e2e-suite");
  }
  if (tests >= 12) {
    score += 2;
    signals.push(`many-cases(${tests})`);
  }
  if (invariantHits === 0) {
    score += 3;
    signals.push("no-invariant-terms");
  } else if (invariantHits >= 15) {
    score -= 2;
    signals.push(`invariant-dense(${invariantHits})`);
  }

  return {
    path: relPath,
    workspace,
    kind,
    lines,
    tests,
    score,
    signals,
    metrics: {
      viMocks,
      calledAsserts,
      totalExpects,
      domQueries,
      timers,
      invariantHits,
    },
  };
}

function parseArgs(argv: readonly string[]): {
  workspace?: string;
  minScore: number;
  json: boolean;
  summary: boolean;
  limit: number;
} {
  let workspace: string | undefined;
  let minScore = Number.NEGATIVE_INFINITY;
  let json = false;
  let summary = false;
  let limit = 100;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--workspace" && argv[i + 1]) {
      workspace = argv[++i];
    } else if (arg === "--min-score" && argv[i + 1]) {
      minScore = Number(argv[++i]);
    } else if (arg === "--limit" && argv[i + 1]) {
      limit = Number(argv[++i]);
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--summary") {
      summary = true;
    }
  }

  return { workspace, minScore, json, summary, limit };
}

const args = parseArgs(process.argv.slice(2));
const rootDir = process.cwd();
const allReports = collectTestFiles(rootDir)
  .map((file) => analyzeFile(rootDir, file))
  .filter(
    (r) =>
      (!args.workspace || r.workspace === args.workspace) &&
      r.score >= args.minScore,
  )
  .sort((a, b) => b.score - a.score || b.lines - a.lines);

if (args.json) {
  console.log(JSON.stringify(allReports, null, 2));
  process.exit(0);
}

const totalFiles = allReports.length;
const totalLines = allReports.reduce((sum, r) => sum + r.lines, 0);
const totalTests = allReports.reduce((sum, r) => sum + r.tests, 0);
console.log(
  `Scanned ${totalFiles} test files (${totalTests} test declarations, ${totalLines} lines).`,
);

if (args.summary) {
  const byWs = new Map<
    string,
    { files: number; tests: number; lines: number; flagged: number }
  >();
  for (const r of allReports) {
    const key = `${r.workspace} [${r.kind}]`;
    const cur = byWs.get(key) ?? { files: 0, tests: 0, lines: 0, flagged: 0 };
    cur.files += 1;
    cur.tests += r.tests;
    cur.lines += r.lines;
    if (r.score >= 5) cur.flagged += 1;
    byWs.set(key, cur);
  }
  console.log("\nBy workspace (flagged = score >= 5):");
  for (const [key, s] of [...byWs.entries()].sort(
    (a, b) => b[1].lines - a[1].lines,
  )) {
    console.log(
      `  ${key.padEnd(36)} ${String(s.files).padStart(4)} files  ${String(s.tests).padStart(4)} tests  ${String(s.lines).padStart(6)} lines  ${String(s.flagged).padStart(3)} flagged`,
    );
  }
  process.exit(0);
}

console.log(`\nTop ${Math.min(args.limit, allReports.length)} candidates:`);
for (const r of allReports.slice(0, args.limit)) {
  console.log(
    `  [${String(r.score).padStart(2)}] L=${String(r.lines).padStart(4)} T=${String(r.tests).padStart(2)} ${r.path.padEnd(64)} ${r.signals.join(", ")}`,
  );
}
