import { writeFileSync } from "node:fs";
import {
  downloadGithubRepo,
  initGrammars,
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
const shaBody = (await shaResponse.json()) as { sha?: string };
const entries = await downloadGithubRepo(repo, {
  maxArchiveBytes: 20 * 1024 * 1024,
  maxUncompressedBytes: 40 * 1024 * 1024,
  maxFiles: 8000,
  maxFileBytes: 512 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
});
await initGrammars(await loadGrammarBytes());
const output = await packSources(
  entries.map((entry) => ({ path: entry.path, text: new TextDecoder().decode(entry.bytes) })),
  { query: "add retry to the http client", budget: 8000, format: "markdown" },
);
const document = {
  kyCommit: typeof shaBody.sha === "string" ? shaBody.sha : "unknown",
  query: "add retry to the http client",
  budget: 8000,
  format: "markdown",
  rendered: output.rendered,
  result: output.result,
};
const target = new URL("../apps/worker/src/sample-pack.json", import.meta.url);
writeFileSync(target, `${JSON.stringify(document)}\n`);
process.stderr.write(
  `wrote ${target.pathname} used=${output.result.used} bytes=${Buffer.byteLength(JSON.stringify(document))}\n`,
);
