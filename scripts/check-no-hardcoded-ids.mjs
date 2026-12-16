import { readFileSync } from "node:fs";

const config = readFileSync(new URL("../apps/worker/wrangler.jsonc", import.meta.url), "utf8");
if (/"id"\s*:/.test(config) || /[a-f0-9]{32}/i.test(config)) {
  console.error("apps/worker/wrangler.jsonc must not contain a KV namespace id.");
  process.exit(1);
}
console.log("wrangler.jsonc has no hardcoded KV id.");
