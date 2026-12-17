import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  estimateTokens,
  initGrammars,
  packSources,
  type SourceFile,
} from "../packages/core/dist/index.js";
import { loadGrammarBytes } from "../packages/core/dist/node.js";

const root = new URL("../fixtures/shop", import.meta.url);
const files = await collect(root);
const budget = 400;
const query = "add retry to the http client";
await initGrammars(await loadGrammarBytes());
const packed = await packSources(files, { query, budget, format: "markdown" });
const naive = naivePack(files, budget);
const body = `# Retrieval comparison

Fixture only. No repository was downloaded.

## Method

- Corpus: \`fixtures/shop\` (${files.length} files).
- Query: \`${query}\`.
- Budget: ${budget} \`estimate-v1\` tokens for both systems. The budget counts the text each system emits.
- ctxpack: \`packSources\`, embeddings off.
- Naive baseline: files in path order. Whole files are appended until the next one would pass the budget, then the last file is clipped by line so the emitted text still fits. No ranking and no parser.
- A target counts as found when its name appears in the emitted text.

## Results

| System | Tokens used | withRetry | HttpClient |
| --- | ---: | --- | --- |
| ctxpack | ${packed.result.used} | ${found(packed.rendered, "withRetry")} | ${found(packed.rendered, "HttpClient")} |
| naive path order | ${naive.used} | ${found(naive.text, "withRetry")} | ${found(naive.text, "HttpClient")} |

ctxpack files: ${packed.result.files.map((file) => file.path).join(", ") || "(none)"}.
Naive files: ${naive.paths.join(", ") || "(none)"}.
`;
await writeFile(new URL("./RETRIEVAL.md", import.meta.url), body);
process.stdout.write(body);

function found(text: string, name: string): string {
  return text.includes(name) ? "yes" : "no";
}

function naivePack(
  sources: readonly SourceFile[],
  tokenBudget: number,
): {
  text: string;
  used: number;
  paths: string[];
} {
  const ordered = [...sources].sort((a, b) => a.path.localeCompare(b.path));
  const chunks: string[] = [];
  const paths: string[] = [];
  for (const file of ordered) {
    const piece = `# ${file.path}\n${file.text}`;
    const room = [...chunks, piece].join("\n");
    if (estimateTokens(room) <= tokenBudget) {
      chunks.push(piece);
      paths.push(file.path);
      continue;
    }
    if (chunks.length > 0) break;
    const lines = piece.split("\n");
    const kept: string[] = [];
    for (const line of lines) {
      const trial = [...kept, line].join("\n");
      if (kept.length > 0 && estimateTokens(trial) > tokenBudget) break;
      kept.push(line);
    }
    chunks.push(kept.join("\n"));
    paths.push(file.path);
    break;
  }
  const text = chunks.join("\n");
  return { text, used: estimateTokens(text), paths };
}

async function collect(directory: URL): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".ts")) {
        const relative = path.slice(fileURLToPath(directory).length + 1).replaceAll("\\", "/");
        out.push({ path: relative, text: await readFile(path, "utf8") });
      }
    }
  }
  await walk(fileURLToPath(directory));
  return out;
}

function fileURLToPath(url: URL): string {
  return decodeURIComponent(url.pathname);
}
