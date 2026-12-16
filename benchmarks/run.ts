import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { cpus, arch, totalmem } from "node:os";
import { getEncoding } from "js-tiktoken";
import {
  LIMITS,
  downloadGithubRepo,
  estimateTokens,
  initGrammars,
  memoryCache,
  packSources,
  parseGithubRepo,
  type SourceFile,
} from "../packages/core/dist/index.js";
import { loadGrammarBytes } from "../packages/core/dist/node.js";

interface Target {
  url: string;
  query: string;
}

const TARGETS: Target[] = [
  {
    url: "https://github.com/sindresorhus/ky",
    query: "add retry to the http client",
  },
  {
    url: "https://github.com/go-chi/chi",
    query: "add a timeout middleware",
  },
  {
    url: "https://github.com/dtolnay/anyhow",
    query: "add context to an error",
  },
  {
    url: "https://github.com/pallets/itsdangerous",
    query: "sign a token",
  },
];

const BUDGETS = [8_000, 32_000];

const DOWNLOAD = {
  maxArchiveBytes: 20 * 1024 * 1024,
  maxUncompressedBytes: 40 * 1024 * 1024,
  maxFiles: LIMITS.cliMaxFiles,
  maxFileBytes: LIMITS.cliMaxFileBytes,
  maxTotalBytes: LIMITS.cliMaxTotalBytes,
};

interface Sample {
  budget: number;
  coldMs: number;
  warmMs: number;
  filesParsed: number;
  symbols: number;
  used: number;
  includedFull: number;
  includedSignature: number;
  filesPacked: number;
  estimateTokens: number;
  cl100kTokens: number;
  relativeError: number;
}

interface Row {
  repo: string;
  sha: string;
  archiveBytes: number;
  entries: number;
  sourceFiles: number;
  workerEligible: boolean;
  samples: Sample[];
  error?: string;
}

const encoder = getEncoding("cl100k_base");

const initStarted = performance.now();
await initGrammars(await loadGrammarBytes());
const initMs = performance.now() - initStarted;

const rows: Row[] = [];
for (const target of TARGETS) {
  rows.push(await measure(target));
}

const cpu = cpus()[0]?.model ?? "unknown";
const commit = git(["rev-parse", "HEAD"]);
const body = render(rows, {
  node: process.version,
  cpu,
  arch: arch(),
  memoryGiB: Math.round(totalmem() / 1024 / 1024 / 1024),
  commit,
  initMs,
  when: new Date().toISOString(),
});
writeFileSync(new URL("./RESULTS.md", import.meta.url), body);
process.stdout.write(body);

async function measure(target: Target): Promise<Row> {
  const parsed = parseGithubRepo(target.url);
  const repo = `${parsed.owner}/${parsed.repo}`;
  const sha = await commitSha(parsed.owner, parsed.repo);
  try {
    const started = performance.now();
    const entries = await downloadGithubRepo(parsed, DOWNLOAD);
    const downloadMs = performance.now() - started;
    const files: SourceFile[] = entries.map((entry) => ({
      path: entry.path,
      text: new TextDecoder().decode(entry.bytes),
    }));
    const archiveBytes = entries.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);
    const sourceFiles = files.filter((file) =>
      /\.(tsx?|jsx?|mjs|cjs|py|go|rs)$/.test(file.path),
    ).length;
    const samples: Sample[] = [];
    for (const budget of BUDGETS) {
      const coldStarted = performance.now();
      const cold = await packSources(files, { query: target.query, budget, format: "markdown" });
      const coldMs = performance.now() - coldStarted;
      const cache = memoryCache();
      await packSources(files, { query: target.query, budget, format: "markdown", cache });
      const warmStarted = performance.now();
      const warm = await packSources(files, {
        query: target.query,
        budget,
        format: "markdown",
        cache,
      });
      const warmMs = performance.now() - warmStarted;
      const cl100k = encoder.encode(cold.rendered).length;
      const estimated = estimateTokens(cold.rendered);
      samples.push({
        budget,
        coldMs: round(coldMs),
        warmMs: round(warmMs),
        filesParsed: cold.result.stats.filesParsed,
        symbols: cold.result.stats.symbols,
        used: cold.result.used,
        includedFull: cold.result.stats.includedFull,
        includedSignature: cold.result.stats.includedSignature,
        filesPacked: cold.result.files.length,
        estimateTokens: estimated,
        cl100kTokens: cl100k,
        relativeError: cl100k === 0 ? 0 : (estimated - cl100k) / cl100k,
      });
      if (warm.rendered !== cold.rendered) {
        throw new Error(`${repo} warm render differed from the cold render`);
      }
    }
    process.stderr.write(`${repo} downloaded in ${round(downloadMs)} ms\n`);
    return {
      repo,
      sha,
      archiveBytes,
      entries: entries.length,
      sourceFiles,
      workerEligible:
        archiveBytes <= LIMITS.workerMaxUncompressedBytes &&
        entries.length <= LIMITS.workerMaxFiles,
      samples,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${repo} failed: ${message}\n`);
    return {
      repo,
      sha,
      archiveBytes: 0,
      entries: 0,
      sourceFiles: 0,
      workerEligible: false,
      samples: [],
      error: message,
    };
  }
}

async function commitSha(owner: string, repo: string): Promise<string> {
  const url = `https://api.github.com/repos/${owner}/${repo}/commits/HEAD`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "ctxpack/0.1.0 (+https://github.com/benslamahassen/ctxpack)",
        },
      });
      if (response.ok) {
        const body = (await response.json()) as { sha?: string };
        if (typeof body.sha === "string") return body.sha;
      } else if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      } else return `unavailable (HTTP ${response.status})`;
    } catch (error) {
      if (attempt === 1)
        return `unavailable (${error instanceof Error ? error.message : "request failed"})`;
    }
  }
  return "unavailable";
}

function render(
  measured: Row[],
  meta: {
    node: string;
    cpu: string;
    arch: string;
    memoryGiB: number;
    commit: string;
    initMs: number;
    when: string;
  },
): string {
  const lines = [
    "# Benchmark results",
    "",
    "These numbers were measured by `pnpm bench` (`benchmarks/run.ts`). They are wall-clock times on one machine, not a claim about other hardware.",
    "",
    "## Method",
    "",
    `- When: ${meta.when}`,
    `- Machine: ${meta.cpu}, ${meta.arch}, ${meta.memoryGiB} GiB RAM`,
    `- Runtime: Node ${meta.node}`,
    `- ctxpack git HEAD at measurement time: ${meta.commit}. The sources measured are the working tree. If HEAD is older than this file, the run happened before the results were committed.`,
    `- Grammar init (WASM load, once): ${round(meta.initMs)} ms. Init is not included in the pack times below.`,
    "- Download: GitHub tarball via `downloadGithubRepo` (codeload.github.com). Download time is excluded from pack time.",
    "- Cold pack: `packSources` with no parse cache. Includes tree-sitter parse, import resolution, BM25, graph proximity, budget fitting, and Markdown render.",
    "- Warm pack: the same call after one untimed pack filled an in-memory parse cache. Rank and render still run.",
    "- Query and budget are listed per row. Embeddings were off.",
    "- Token counter: `estimate-v1`. `cl100k` is `js-tiktoken` `cl100k_base` on the rendered Markdown. Relative error is `(estimate - cl100k) / cl100k`.",
    "- `worker eligible` means the decoded file bytes and tar entry count are within the public API caps. The benchmark itself uses the CLI caps. The compressed-size cap is enforced on download by the playground and is not re-measured here.",
    "",
    "## Results",
    "",
    "| Repo | Commit | Budget | Cold ms | Warm ms | Files parsed | Symbols | Packed files | Full | Signatures | estimate-v1 | cl100k | Error |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const row of measured) {
    if (row.error) {
      lines.push(
        `| ${row.repo} | ${shortSha(row.sha)} |  |  |  |  |  |  |  |  |  |  | failed: ${row.error.replaceAll("|", "/")} |`,
      );
      continue;
    }
    for (const sample of row.samples) {
      lines.push(
        `| ${row.repo} | ${shortSha(row.sha)} | ${sample.budget} | ${sample.coldMs} | ${sample.warmMs} | ${sample.filesParsed} | ${sample.symbols} | ${sample.filesPacked} | ${sample.includedFull} | ${sample.includedSignature} | ${sample.estimateTokens} | ${sample.cl100kTokens} | ${percent(sample.relativeError)} |`,
      );
    }
  }
  lines.push("", "## Notes", "");
  for (const row of measured) {
    if (row.error) continue;
    lines.push(
      `- ${row.repo} @ ${row.sha}: decoded file bytes ${row.archiveBytes}, tar entries ${row.entries}, ${row.sourceFiles} source files by extension, worker eligible: ${row.workerEligible ? "yes" : "no"}.`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function shortSha(sha: string): string {
  return /^[0-9a-f]{40}$/i.test(sha) ? sha.slice(0, 10) : sha;
}

function percent(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${(value * 100).toFixed(1)}%`;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function git(args: string[]): string {
  try {
    return execFileSync("git", args, { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}
