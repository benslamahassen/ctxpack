import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/setup-cloudflare.mjs");
const deployConfig = join(root, "apps/worker/wrangler.deploy.jsonc");
const namespaceId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const dirs: string[] = [];

afterEach(() => {
  rmSync(deployConfig, { force: true });
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("setup-cloudflare", () => {
  it("reuses an owned bucket when list output omits it", () => {
    const result = runSetup({
      buckets: "Listing buckets...\nname: other-bucket\ncreation_date: 2026-01-01\n",
      createBucket: ownedBucketError(),
    });
    expect(result.status).toBe(0);
    expect(readFileSync(deployConfig, "utf8")).toContain(namespaceId);
  });

  it("reuses an existing KV namespace when create reports it", () => {
    const result = runSetup({
      namespaces: [],
      createNamespace: existingNamespaceError(),
      namespacesAfterCreate: [{ id: namespaceId, title: "ctxpack-meta" }],
      buckets: "Listing buckets...\nname: ctxpack-blobs\ncreation_date: 2026-01-01\n",
    });
    expect(result.status).toBe(0);
    expect(readFileSync(deployConfig, "utf8")).toContain(namespaceId);
  });

  it("fails when bucket create hits a real API error", () => {
    const result = runSetup({
      buckets: "Listing buckets...\n",
      createBucket: {
        status: 1,
        stderr:
          "A request to the Cloudflare API (/accounts/example/r2/buckets) failed.\nAuthentication error [code: 10000]\n",
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Authentication error");
  });

  it("fails when KV create hits a real API error", () => {
    const result = runSetup({
      namespaces: [],
      createNamespace: {
        status: 1,
        stderr:
          "A request to the Cloudflare API (/accounts/example/storage/kv/namespaces) failed.\nAuthentication error [code: 10000]\n",
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Authentication error");
  });
});

function ownedBucketError() {
  return {
    status: 1,
    stderr:
      "A request to the Cloudflare API (/accounts/example/r2/buckets) failed.\n\n  The bucket you tried to create already exists, and you own it. [code: 10004]\n",
  };
}

function existingNamespaceError() {
  return {
    status: 1,
    stderr:
      'A KV namespace with the title "ctxpack-meta" already exists.\n\nYou can list existing namespaces with their IDs by running:\n  wrangler kv namespace list\n',
  };
}

function runSetup(scenario: {
  namespaces?: unknown;
  namespacesAfterCreate?: unknown;
  createNamespace?: { status: number; stderr: string };
  buckets?: string;
  createBucket?: { status: number; stderr: string };
}) {
  const dir = mkdtempSync(join(tmpdir(), "ctxpack-setup-"));
  dirs.push(dir);
  const stub = join(dir, "pnpm");
  writeFileSync(
    stub,
    `#!/usr/bin/env node
const { existsSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
const wrangler = args[args.indexOf("wrangler") + 1] ? args.slice(args.indexOf("wrangler") + 1) : [];
const scenario = JSON.parse(process.env.CTXPACK_SETUP_SCENARIO ?? "{}");
const marker = join(${JSON.stringify(dir)}, "kv-created");
const key = wrangler.join(" ");
if (key === "kv namespace list") {
  const listed = existsSync(marker) ? scenario.namespacesAfterCreate : scenario.namespaces;
  process.stdout.write(JSON.stringify(listed ?? [{ id: "${namespaceId}", title: "ctxpack-meta" }]));
  process.exit(0);
}
if (key === "kv namespace create ctxpack-meta") {
  writeFileSync(marker, "1");
  const created = scenario.createNamespace;
  if (created) {
    process.stderr.write(created.stderr);
    process.exit(created.status);
  }
  process.stdout.write("id: ${namespaceId}\\n");
  process.exit(0);
}
if (key === "r2 bucket list") {
  process.stdout.write(scenario.buckets ?? "Listing buckets...\\nname: ctxpack-blobs\\n");
  process.exit(0);
}
if (key === "r2 bucket create ctxpack-blobs") {
  const created = scenario.createBucket;
  if (created) {
    process.stderr.write(created.stderr);
    process.exit(created.status);
  }
  process.stdout.write("Created bucket ctxpack-blobs.\\n");
  process.exit(0);
}
process.stderr.write("unexpected wrangler " + key);
process.exit(1);
`,
  );
  chmodSync(stub, 0o755);
  return spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH ?? ""}`,
      CLOUDFLARE_API_TOKEN: "test-token",
      CLOUDFLARE_ACCOUNT_ID: "test-account",
      CTXPACK_SETUP_SCENARIO: JSON.stringify(scenario),
    },
  });
}
