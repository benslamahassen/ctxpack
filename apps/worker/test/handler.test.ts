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
    const redirected = await handle(
      post({ repo: "https://github.com/owner/repo", query: "retry" }),
      env,
      fakeDeps(async (input) => {
        calls.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/archive" },
        });
      }),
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
    deps.pack = packSources;
    deps.ensureInit = ensureGrammars;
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
    const again = (await second.json()) as { cached: boolean };
    expect(again.cached).toBe(true);
    expect(fetches).toBe(1);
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
