import { access, copyFile, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const require = createRequire(join(root, "packages/core/package.json"));
const outDir = join(root, "packages/core/wasm");

const files = [
  ["web-tree-sitter", "web-tree-sitter.wasm"],
  ["tree-sitter-javascript", "tree-sitter-javascript.wasm"],
  ["tree-sitter-typescript", "tree-sitter-typescript.wasm"],
  ["tree-sitter-typescript", "tree-sitter-tsx.wasm"],
  ["tree-sitter-python", "tree-sitter-python.wasm"],
  ["tree-sitter-go", "tree-sitter-go.wasm"],
  ["tree-sitter-rust", "tree-sitter-rust.wasm"],
];

async function packageRoot(name) {
  const entry = require.resolve(name);
  let dir = dirname(entry);
  for (let i = 0; i < 8; i++) {
    try {
      const json = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
      if (json.name === name) return dir;
    } catch {
      // keep walking
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`Cannot locate package root for ${name}`);
}

await mkdir(outDir, { recursive: true });

for (const [name, file] of files) {
  const source = join(await packageRoot(name), file);
  await access(source);
  await copyFile(source, join(outDir, file));
  console.log(`wasm ${file}`);
}
