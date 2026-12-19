import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(root, "apps/worker/wrangler.jsonc");
const outPath = join(root, "apps/worker/wrangler.deploy.jsonc");
const namespaceTitle = "ctxpack-meta";
const bucketName = "ctxpack-blobs";

if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
  console.log(
    "CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID is not set; skipping Cloudflare resource setup.",
  );
  process.exit(0);
}

const namespaceId = ensureNamespace();
ensureBucket();

const source = readFileSync(configPath, "utf8");
const patched = source.replace(
  /"kv_namespaces"\s*:\s*\[\s*\{\s*"binding"\s*:\s*"CTXPACK_META"\s*\}\s*\]/,
  `"kv_namespaces": [{ "binding": "CTXPACK_META", "id": "${namespaceId}" }]`,
);
if (patched === source) {
  console.error("Could not find the CTXPACK_META binding in wrangler.jsonc.");
  process.exit(1);
}
writeFileSync(outPath, patched);
console.log(`Wrote ${outPath} with KV namespace ${namespaceId} and R2 bucket ${bucketName}.`);

function ensureNamespace() {
  let namespaceId = findNamespaceId(wranglerJson(["kv", "namespace", "list"]));
  if (!namespaceId) {
    const created = runWrangler(["kv", "namespace", "create", namespaceTitle]);
    if (created.status === 0) {
      namespaceId = created.text.match(/[a-f0-9]{32}/i)?.[0];
    } else if (isExistingNamespace(created.text)) {
      namespaceId = findNamespaceId(wranglerJson(["kv", "namespace", "list"]));
    } else {
      fail(created);
    }
  }
  if (!namespaceId || !/^[a-f0-9]{32}$/i.test(namespaceId)) {
    console.error("Could not determine the CTXPACK_META namespace id.");
    process.exit(1);
  }
  return namespaceId;
}

function ensureBucket() {
  const listed = runWrangler(["r2", "bucket", "list"]);
  if (listed.status !== 0) fail(listed);
  if (bucketNamesFromList(listed.text).includes(bucketName)) return;
  const created = runWrangler(["r2", "bucket", "create", bucketName]);
  if (created.status === 0 || isOwnedBucket(created.text)) return;
  fail(created);
}

function findNamespaceId(kvList) {
  const namespaces = Array.isArray(kvList) ? kvList : [];
  return namespaces.find((item) => item && item.title === namespaceTitle)?.id;
}

function bucketNamesFromList(text) {
  const plain = stripAnsi(text);
  const names = [];
  for (const match of plain.matchAll(/(?:^|\n)\s*name:\s+(\S+)/gi)) names.push(match[1]);
  names.push(...bucketNames(parseJsonFragment(plain)));
  return names;
}

function isOwnedBucket(text) {
  const plain = stripAnsi(text);
  return /already exists, and you own it/i.test(plain) || /\[code:\s*10004\]/i.test(plain);
}

function isExistingNamespace(text) {
  const plain = stripAnsi(text);
  return /KV namespace with the title ["']ctxpack-meta["'] already exists/i.test(plain);
}

function wranglerJson(args) {
  return parseJsonFragment(wrangler(args)) ?? [];
}

function parseJsonFragment(text) {
  const start =
    text.indexOf("[") >= 0 && (text.indexOf("{") < 0 || text.indexOf("[") < text.indexOf("{"))
      ? text.indexOf("[")
      : text.indexOf("{");
  if (start < 0) return undefined;
  return JSON.parse(text.slice(start));
}

function bucketNames(value) {
  if (Array.isArray(value)) return value.map((bucket) => bucket.name).filter(Boolean);
  if (value && Array.isArray(value.buckets))
    return value.buckets.map((bucket) => bucket.name).filter(Boolean);
  return [];
}

function wrangler(args) {
  const result = runWrangler(args);
  if (result.status !== 0) fail(result);
  return result.text;
}

function runWrangler(args) {
  const result = spawnSync("pnpm", ["--filter", "@ctxpack/worker", "exec", "wrangler", ...args], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    text: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  };
}

function fail(result) {
  process.stderr.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  process.exit(result.status ?? 1);
}

function stripAnsi(text) {
  const esc = String.fromCharCode(27);
  return text
    .split(esc)
    .map((part, index) => (index === 0 ? part : part.replace(/^\[[0-9;]*m/, "")))
    .join("");
}
