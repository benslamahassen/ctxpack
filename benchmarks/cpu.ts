import { cpuUsage } from "node:process";
import { cpus, arch } from "node:os";
import { writeFileSync } from "node:fs";
import {
  downloadGithubRepo,
  initGrammars,
  memoryCache,
  packSources,
  parseGithubRepo,
} from "../packages/core/dist/index.js";
import { loadGrammarBytes } from "../packages/core/dist/node.js";

const repo = parseGithubRepo("https://github.com/sindresorhus/ky");
const shaResponse = await fetch("https://api.github.com/repos/sindresorhus/ky/commits/HEAD", {
  headers: {
    accept: "application/vnd.github+json",
    "user-agent": "ctxpack/0.1.0 (+https://github.com/benslamahassen/ctxpack)",
  },
});
const sha = ((await shaResponse.json()) as { sha?: string }).sha ?? "unknown";
const entries = await downloadGithubRepo(repo, {
  maxArchiveBytes: 20 * 1024 * 1024,
  maxUncompressedBytes: 40 * 1024 * 1024,
  maxFiles: 8000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
});
const files = entries.map((entry) => ({
  path: entry.path,
  text: new TextDecoder().decode(entry.bytes),
}));
const bytes = await loadGrammarBytes();
const initCpu = cpuUsage();
await initGrammars(bytes);
const init = cpuMs(cpuUsage(initCpu));
const coldCpu = cpuUsage();
const cold = await packSources(files, {
  query: "add retry to the http client",
  budget: 8000,
  format: "markdown",
});
const coldMs = cpuMs(cpuUsage(coldCpu));
const cache = memoryCache();
await packSources(files, {
  query: "add retry to the http client",
  budget: 8000,
  format: "markdown",
  cache,
});
const warmCpu = cpuUsage();
const warm = await packSources(files, {
  query: "add retry to the http client",
  budget: 8000,
  format: "markdown",
  cache,
});
const warmMs = cpuMs(cpuUsage(warmCpu));
if (warm.rendered !== cold.rendered) throw new Error("warm render differed");
const body = `# CPU time

These numbers are Node process CPU time (\`process.cpuUsage()\`, user + system). They are not Cloudflare's isolate CPU timer. A Workers Free request is cancelled at 10ms of CPU (error 1102). A Paid plan can raise that with \`limits.cpu_ms\` (the deploy notes use 30000).

## Method

- When: ${new Date().toISOString()}
- Machine: ${cpus()[0]?.model ?? "unknown"}, ${arch()}
- Runtime: Node ${process.version}
- Repository: sindresorhus/ky @ ${sha}
- Query: \`add retry to the http client\`. Budget: 8000 \`estimate-v1\`. Embeddings off. Download time is excluded.
- Init: \`initGrammars\` of the six tree-sitter modules, measured once.
- Cold pack: \`packSources\` with an empty parse cache, after init. Includes parse, rank, fit, and Markdown render.
- Warm pack: the same call after one untimed pack filled an in-memory parse cache. Rank and render still run. The parser does not reparse cached files.

## Results

| Step | CPU ms | Free 10ms | Paid 30000ms |
| --- | ---: | --- | --- |
| Grammar init | ${init} | exceeds | fits |
| Cold pack | ${coldMs} | exceeds | fits |
| Warm pack | ${warmMs} | exceeds | fits |

Cold pack parsed ${cold.result.stats.filesParsed} files and ${cold.result.stats.symbols} symbols. \`parseMs\` on that result (wall clock, not CPU) was ${cold.result.timings?.parseMs}. Warm \`parseMs\` was ${warm.result.timings?.parseMs}.

The hosted demo does not run these steps. It returns a precomputed sample and does not initialize the parser.
`;
writeFileSync(new URL("./CPU.md", import.meta.url), body);
process.stdout.write(body);
function cpuMs(sample: { user: number; system: number }): number {
  return Math.round((sample.user + sample.system) / 100) / 10;
}
