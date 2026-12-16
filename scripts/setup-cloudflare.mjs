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

const kvList = wranglerJson(["kv", "namespace", "list"]);
const namespaces = Array.isArray(kvList) ? kvList : [];
let namespaceId = namespaces.find((item) => item && item.title === namespaceTitle)?.id;
if (!namespaceId) {
  const created = wrangler(["kv", "namespace", "create", namespaceTitle]);
  namespaceId = created.match(/[a-f0-9]{32}/i)?.[0];
}
if (!namespaceId || !/^[a-f0-9]{32}$/i.test(namespaceId)) {
  console.error("Could not determine the CTXPACK_META namespace id.");
  process.exit(1);
}

const buckets = wranglerJson(["r2", "bucket", "list"]);
const names = bucketNames(buckets);
if (!names.includes(bucketName)) wrangler(["r2", "bucket", "create", bucketName]);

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

function wrangler(args) {
  const result = spawnSync("pnpm", ["--filter", "@ctxpack/worker", "exec", "wrangler", ...args], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    process.exit(result.status ?? 1);
  }
  return `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
}

function wranglerJson(args) {
  const text = wrangler(args);
  const start =
    text.indexOf("[") >= 0 && (text.indexOf("{") < 0 || text.indexOf("[") < text.indexOf("{"))
      ? text.indexOf("[")
      : text.indexOf("{");
  if (start < 0) return [];
  return JSON.parse(text.slice(start));
}

function bucketNames(value) {
  if (Array.isArray(value)) return value.map((bucket) => bucket.name).filter(Boolean);
  if (value && Array.isArray(value.buckets))
    return value.buckets.map((bucket) => bucket.name).filter(Boolean);
  return [];
}
