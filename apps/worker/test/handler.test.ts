import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { estimateTokens, packSources } from "@ctxpack/core";
import { handle, type HandlerDeps, type WorkerBindings } from "../src/handler.js";
import { playgroundHtml } from "../src/page.js";
import { ensureGrammars } from "../../../packages/core/test/grammars.ts";

describe("worker API", () => {
  it("serves the playground with the brand footer and no innerHTML", async () => {
    const response = await handle(
      new Request("https://ctxpack.codebyben.dev/"),
      memoryEnv(),
      fakeDeps(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toContain("connect-src 'self'");
    const html = await response.text();
    expect(html).toContain("https://codebyben.dev");
    expect(html).toContain("https://github.com/benslamahassen/ctxpack");
    expect(html).toContain("#7C5CFF");
    expect(html).toContain("textContent");
    expect(html).not.toContain("innerHTML");
    expect(html).toContain("run locally via CLI");
    expect(playgroundHtml()).toBe(html);
  });

  it("rejects non-GitHub URLs and redirect targets before reading an archive", async () => {
    const env = memoryEnv();
    const bad = await handle(
      post({ repo: "https://example.com/owner/repo", query: "retry" }),
      env,
      fakeDeps(),
    );
    expect(bad.status).toBe(400);
    const calls: string[] = [];
    const redirectDeps = fakeDeps(async (input) => {
      calls.push(String(input));
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/archive" },
      });
    });
    redirectDeps.livePack = true;
    const redirected = await handle(
      post({ repo: "https://github.com/owner/repo", query: "retry" }),
      env,
      redirectDeps,
    );
    expect(redirected.status).toBe(502);
    expect(calls).toEqual(["https://codeload.github.com/owner/repo/tar.gz/HEAD"]);
  });

  it("packs a public archive and serves the second request from cache", async () => {
    await ensureGrammars();
    const archive = gzipSync(
      tar([
        {
          name: "demo-sha/src/client.ts",
          body: "export class HttpClient {\n  get(path: string) { return path; }\n}\n",
        },
      ]),
    );
    let fetches = 0;
    const deps = fakeDeps(async () => {
      fetches += 1;
      return new Response(archive, {
        status: 200,
        headers: { "content-type": "application/gzip" },
      });
    });
    deps.livePack = true;
    deps.pack = packSources;
    let inits = 0;
    deps.ensureInit = async () => {
      inits += 1;
      await ensureGrammars();
    };
    const env = memoryEnv();
    const first = await handle(
      post({ repo: "https://github.com/example/demo", query: "http client", budget: "4k" }),
      env,
      deps,
    );
    expect(first.status).toBe(200);
    const body = (await first.json()) as {
      rendered: string;
      cached: boolean;
      result: { used: number; budget: number };
    };
    expect(body.cached).toBe(false);
    expect(body.rendered).toContain("HttpClient");
    expect(body.result.used).toBeLessThanOrEqual(body.result.budget);
    expect(estimateTokens(body.rendered)).toBe(body.result.used);
    const second = await handle(
      post({ repo: "https://github.com/example/demo", query: "http client", budget: "4k" }),
      env,
      deps,
    );
    const again = (await second.json()) as { cached: boolean; timing: { parseMs: number } };
    expect(again.cached).toBe(true);
    expect(fetches).toBe(1);
    expect(inits).toBe(1);
    expect(again.timing.parseMs).toBe(0);
  });

  it("rate limits a repeated client", async () => {
    const env = memoryEnv();
    const deps = fakeDeps();
    deps.now = () => 1_700_000_000_000;
    let status = 200;
    for (let i = 0; i < 9; i++) {
      const response = await handle(
        post({ repo: "https://example.com/a/b", query: "x" }),
        env,
        deps,
      );
      status = response.status;
    }
    expect(status).toBe(429);
  });

  it("serves the ky sample without parsing and refuses other repos", async () => {
    let inits = 0;
    let packs = 0;
    let fetches = 0;
    const deps = fakeDeps(async () => {
      fetches += 1;
      return new Response("no", { status: 500 });
    });
    deps.ensureInit = async () => {
      inits += 1;
    };
    deps.pack = async () => {
      packs += 1;
      throw new Error("pack should not run");
    };
    const started = process.cpuUsage();
    const response = await handle(
      post({
        repo: "https://github.com/sindresorhus/ky",
        query: "add retry to the http client",
        budget: "8k",
      }),
      memoryEnv(),
      deps,
    );
    const used = process.cpuUsage(started);
    const cpuMs = (used.user + used.system) / 1000;
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sample: boolean;
      cached: boolean;
      rendered: string;
      timing: { parseMs: number };
      result: { used: number; budget: number };
    };
    expect(body.sample).toBe(true);
    expect(body.cached).toBe(false);
    expect(body.rendered).toContain("# ctxpack");
    expect(body.result.used).toBeLessThanOrEqual(body.result.budget);
    expect(body.timing.parseMs).toBe(0);
    expect(inits).toBe(0);
    expect(packs).toBe(0);
    expect(fetches).toBe(0);
    expect(cpuMs).toBeLessThan(10);
    const refused = await handle(
      post({ repo: "https://github.com/example/demo", query: "http client", budget: "4k" }),
      memoryEnv(),
      deps,
    );
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("run locally via CLI");
    expect(inits).toBe(0);
  });

  it("keeps different subtrees in different cache entries", async () => {
    const archive = gzipSync(
      tar([
        {
          name: "demo-sha/src/http/client.ts",
          body: "export class HttpClient {\n  get(path: string) { return path; }\n}\n",
        },
        {
          name: "demo-sha/src/billing.ts",
          body: "export function invoiceTotal() { return 1; }\n",
        },
      ]),
    );
    let inits = 0;
    const deps = fakeDeps(async () => {
      return new Response(archive, {
        status: 200,
        headers: { "content-type": "application/gzip" },
      });
    });
    deps.livePack = true;
    deps.ensureInit = async () => {
      inits += 1;
    };
    deps.pack = async (_files, options) => ({
      rendered: `sub:${options.subpath ?? ""}`,
      result: {
        version: 1,
        query: options.query,
        budget: options.budget,
        used: 1,
        tokenCounter: "estimate-v1",
        truncated: false,
        warnings: [],
        stats: {
          filesDiscovered: 0,
          filesParsed: 0,
          symbols: 0,
          includedFull: 0,
          includedSignature: 0,
          skippedIgnored: 0,
        },
        files: [],
      },
    });
    const env = memoryEnv();
    const http = await handle(
      post({
        repo: "https://github.com/example/demo/tree/main/src/http",
        query: "client",
        budget: "4k",
      }),
      env,
      deps,
    );
    const billing = await handle(
      post({
        repo: "https://github.com/example/demo/tree/main/src/billing",
        query: "client",
        budget: "4k",
      }),
      env,
      deps,
    );
    const httpBody = (await http.json()) as { rendered: string; cached: boolean };
    const billingBody = (await billing.json()) as { rendered: string; cached: boolean };
    expect(http.status).toBe(200);
    expect(billing.status).toBe(200);
    expect(httpBody.cached).toBe(false);
    expect(billingBody.cached).toBe(false);
    expect(httpBody.rendered).toBe("sub:src/http");
    expect(billingBody.rendered).toBe("sub:src/billing");
    const repeat = await handle(
      post({
        repo: "https://github.com/example/demo/tree/main/src/http",
        query: "client",
        budget: "4k",
      }),
      env,
      deps,
    );
    const repeatBody = (await repeat.json()) as {
      rendered: string;
      cached: boolean;
      timing: { parseMs: number };
    };
    expect(repeatBody.cached).toBe(true);
    expect(repeatBody.rendered).toBe("sub:src/http");
    expect(repeatBody.timing.parseMs).toBe(0);
    expect(inits).toBe(2);
  });
});

function post(body: unknown): Request {
  return new Request("https://ctxpack.codebyben.dev/api/pack", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
    body: JSON.stringify(body),
  });
}

function fakeDeps(fetchImpl?: typeof fetch): HandlerDeps {
  return {
    ensureInit: async () => undefined,
    pack: async () => {
      throw new Error("pack should not run");
    },
    fetch: fetchImpl ?? (async () => new Response("no", { status: 500 })),
    now: () => 1_700_000_000_000,
    livePack: false,
  };
}

function memoryEnv(): WorkerBindings {
  const kv = new Map<string, string>();
  const blobs = new Map<string, string>();
  return {
    CTXPACK_META: {
      async get(key) {
        return kv.get(key) ?? null;
      },
      async put(key, value) {
        kv.set(key, value);
      },
    },
    CTXPACK_BLOBS: {
      async get(key) {
        const value = blobs.get(key);
        if (value === undefined) return null;
        return { text: async () => value };
      },
      async put(key, value) {
        blobs.set(key, value);
      },
    },
  };
}

function tar(files: { name: string; body: string }[]): Buffer {
  const chunks: Buffer[] = [];
  for (const file of files) {
    const body = Buffer.from(file.body);
    chunks.push(header(file.name, body.length));
    chunks.push(body);
    chunks.push(Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

function header(name: string, size: number): Buffer {
  const bytes = Buffer.alloc(512);
  bytes.write(name, 0, 100, "utf8");
  bytes.write(size.toString(8).padStart(11, "0"), 124, 12, "utf8");
  for (let i = 148; i < 156; i++) bytes[i] = 32;
  bytes[156] = "0".charCodeAt(0);
  bytes.write("ustar", 257, 6, "utf8");
  bytes.write("00", 263, 2, "utf8");
  let sum = 0;
  for (const byte of bytes) sum += byte;
  bytes.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "utf8");
  return bytes;
}
