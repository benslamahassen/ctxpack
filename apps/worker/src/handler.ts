import {
  CtxpackError,
  EXTRACT_VERSION,
  isCtxpackError,
  isImmutableRef,
  LIMITS,
  PACK_VERSION,
  RANK_VERSION,
  TOKEN_COUNTER,
  downloadGithubRepo,
  parseBudget,
  parseGithubRepo,
  rateLimit,
  sha256Hex,
  type CounterStore,
  type GithubRepo,
  type PackFormat,
  type PackOutput,
  type PackSourcesOptions,
  type SourceFile,
} from "@ctxpack/core";
import { playgroundHtml } from "./page.js";
import {
  isSampleRequest,
  LIVE_PACK_OFF,
  normalizeSubpath,
  PACK_CACHE_KEY_VERSION,
  sampleOutput,
} from "./sample.js";

const WORKER_MAX_BUDGET = 64_000;
const GLOBAL_LIMIT = 40;

export interface WorkerBindings {
  CTXPACK_META: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
  };
  CTXPACK_BLOBS: {
    get(key: string): Promise<{ text(): Promise<string> } | null>;
    put(key: string, value: string): Promise<unknown>;
  };
}

export interface HandlerDeps {
  ensureInit(): Promise<void>;
  pack(files: readonly SourceFile[], options: PackSourcesOptions): Promise<PackOutput>;
  fetch: typeof fetch;
  now(): number;
  livePack: boolean;
}

export interface RequestTiming {
  handlerMs: number;
  parseMs: number;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

export async function handle(
  request: Request,
  env: WorkerBindings,
  deps: HandlerDeps,
): Promise<Response> {
  const url = new URL(request.url);
  if (
    request.method === "OPTIONS" &&
    (url.pathname === "/api/pack" || url.pathname === "/api/health")
  ) {
    return new Response(null, { status: 204, headers: cors() });
  }
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/") {
    return new Response(request.method === "HEAD" ? null : playgroundHtml(deps.livePack), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
        ...SECURITY_HEADERS,
      },
    });
  }
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/api/health") {
    if (request.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: { "content-type": "application/json", "cache-control": "no-store", ...cors() },
      });
    }
    return json({ ok: true, livePack: deps.livePack }, 200);
  }
  if (url.pathname !== "/api/pack") return jsonError(404, "NOT_FOUND", "Not found");
  if (request.method !== "POST") return jsonError(405, "INVALID_ARGUMENT", "Use POST");

  const started = deps.now();
  let repoLabel = "";
  try {
    const store = kvStore(env);
    const ipLimit = await rateLimit(
      store,
      clientKey(request),
      LIMITS.workerRateLimit,
      LIMITS.workerRateWindowSec,
      deps.now(),
    );
    if (!ipLimit.allowed) {
      return jsonError(429, "RATE_LIMIT", "Rate limit exceeded. Try again later.", {
        "retry-after": String(ipLimit.retryAfterSec),
        "x-ratelimit-limit": String(ipLimit.limit),
        "x-ratelimit-remaining": "0",
      });
    }
    const globalLimit = await rateLimit(
      store,
      "global",
      GLOBAL_LIMIT,
      LIMITS.workerRateWindowSec,
      deps.now(),
    );
    if (!globalLimit.allowed) {
      return jsonError(429, "RATE_LIMIT", "Rate limit exceeded. Try again later.", {
        "retry-after": String(globalLimit.retryAfterSec),
        "x-ratelimit-limit": String(globalLimit.limit),
        "x-ratelimit-remaining": "0",
      });
    }
    const input = await readInput(request);
    const repo = parseGithubRepo(input.repo, input.ref);
    repoLabel = `${repo.owner}/${repo.repo}`;
    if (input.budget > WORKER_MAX_BUDGET) {
      throw new CtxpackError(
        "INVALID_ARGUMENT",
        `Budget cannot exceed ${WORKER_MAX_BUDGET} tokens on the public API`,
      );
    }
    if (isSampleRequest(repo, input.query, input.budget, input.format)) {
      const timing = requestTiming(deps, started, 0);
      log({ message: "sample pack", repo: repoLabel, ...timing });
      return json(
        responseBody(sampleOutput(), input.format, repo, false, timing, true),
        200,
        rateHeaders(ipLimit),
      );
    }
    if (!deps.livePack) return jsonError(403, "UNAVAILABLE", LIVE_PACK_OFF);
    const { files, cachedArchive } = await loadSources(env, repo, deps);
    const subpath = normalizeSubpath(repo.subpath);
    const packKey = await sha256Hex(
      [
        String(PACK_CACHE_KEY_VERSION),
        String(PACK_VERSION),
        String(EXTRACT_VERSION),
        String(RANK_VERSION),
        TOKEN_COUNTER,
        cachedArchive,
        subpath,
        input.query,
        String(input.budget),
        input.format,
      ].join("\0"),
    );
    const packedKey = `packs/${packKey}.json`;
    const cachedPack = await readJson(env, packedKey);
    if (cachedPack && isPackOutput(cachedPack)) {
      const timing = requestTiming(deps, started, 0);
      log({ message: "pack cache hit", repo: repoLabel, ...timing });
      return json(
        responseBody(cachedPack, input.format, repo, true, timing),
        200,
        rateHeaders(ipLimit),
      );
    }
    await deps.ensureInit();
    const output = await deps.pack(files, {
      query: input.query,
      budget: input.budget,
      format: input.format,
      ...(subpath ? { subpath } : {}),
      maxFiles: LIMITS.workerMaxFiles,
      maxFileBytes: LIMITS.workerMaxFileBytes,
      maxTotalBytes: LIMITS.workerMaxTotalBytes,
    });
    await env.CTXPACK_BLOBS.put(
      packedKey,
      JSON.stringify({ rendered: output.rendered, result: output.result }),
    ).catch((error: unknown) => {
      log({ message: "pack cache write failed", repo: repoLabel, error: errorMessage(error) });
    });
    const timing = requestTiming(deps, started, output.result.timings?.parseMs ?? 0);
    log({
      message: "packed",
      repo: repoLabel,
      files: output.result.stats.filesParsed,
      used: output.result.used,
      ...timing,
    });
    return json(responseBody(output, input.format, repo, false, timing), 200, rateHeaders(ipLimit));
  } catch (error) {
    const coded = isCtxpackError(error) ? error : new CtxpackError("INTERNAL", "Pack failed");
    if (!isCtxpackError(error))
      log({ message: "pack failed", repo: repoLabel, error: errorMessage(error) });
    else log({ message: "pack rejected", repo: repoLabel, code: coded.code });
    return jsonError(statusFor(coded.code), coded.code, coded.message);
  }
}

async function loadSources(
  env: WorkerBindings,
  repo: GithubRepo,
  deps: HandlerDeps,
): Promise<{ files: SourceFile[]; cachedArchive: string }> {
  const ref = repo.ref ?? "HEAD";
  const metaKey = `repo:${repo.owner}/${repo.repo}/${ref}`;
  const metaRaw = await env.CTXPACK_META.get(metaKey);
  const archiveHash = metaRaw ? readHash(metaRaw) : undefined;
  if (archiveHash) {
    const stored = await readJson(env, `sources/${archiveHash}.json`);
    const files = stored ? readStoredFiles(stored) : undefined;
    if (files) return { files, cachedArchive: archiveHash };
  }
  const entries = await downloadGithubRepo(repo, {
    fetch: deps.fetch,
    maxArchiveBytes: LIMITS.workerMaxArchiveBytes,
    maxUncompressedBytes: LIMITS.workerMaxUncompressedBytes,
    maxFiles: LIMITS.workerMaxFiles,
    maxFileBytes: LIMITS.workerMaxFileBytes,
    maxTotalBytes: LIMITS.workerMaxTotalBytes,
    signal: AbortSignal.timeout(20_000),
  });
  const files = entries.map((entry) => ({
    path: entry.path,
    text: new TextDecoder().decode(entry.bytes),
  }));
  const hash = await sha256Hex(files.map((file) => `${file.path}\0${file.text}`).join("\n"));
  const ttl = isImmutableRef(repo.ref) ? LIMITS.workerImmutableTtlSec : LIMITS.workerCacheTtlSec;
  await env.CTXPACK_BLOBS.put(`sources/${hash}.json`, JSON.stringify({ files })).catch(
    (error: unknown) => {
      log({ message: "source cache write failed", error: errorMessage(error) });
    },
  );
  await env.CTXPACK_META.put(metaKey, JSON.stringify({ archiveHash: hash }), {
    expirationTtl: ttl,
  }).catch((error: unknown) => {
    log({ message: "meta cache write failed", error: errorMessage(error) });
  });
  return { files, cachedArchive: hash };
}

async function readInput(
  request: Request,
): Promise<{ repo: string; query: string; budget: number; format: PackFormat; ref?: string }> {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > LIMITS.workerBodyBytes) {
    throw new CtxpackError("LIMIT", "Request body is too large");
  }
  const raw = await request.text();
  if (raw.length > LIMITS.workerBodyBytes)
    throw new CtxpackError("LIMIT", "Request body is too large");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new CtxpackError("INVALID_ARGUMENT", "Body must be JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new CtxpackError("INVALID_ARGUMENT", "Body must be a JSON object");
  }
  const record = body as Record<string, unknown>;
  if (typeof record.repo !== "string" || typeof record.query !== "string") {
    throw new CtxpackError("INVALID_ARGUMENT", "repo and query must be strings");
  }
  let budget: number;
  if (record.budget === undefined) budget = parseBudget("8k");
  else if (typeof record.budget === "string" || typeof record.budget === "number")
    budget = parseBudget(record.budget);
  else throw new CtxpackError("INVALID_ARGUMENT", "budget must be a number or a string such as 8k");
  let format: PackFormat = "markdown";
  if (record.format !== undefined) {
    if (record.format !== "markdown" && record.format !== "xml" && record.format !== "json") {
      throw new CtxpackError("INVALID_ARGUMENT", "format must be markdown, xml, or json");
    }
    format = record.format;
  }
  if (record.ref !== undefined && typeof record.ref !== "string") {
    throw new CtxpackError("INVALID_ARGUMENT", "ref must be a string");
  }
  const ref = typeof record.ref === "string" ? record.ref : undefined;
  return ref === undefined
    ? { repo: record.repo, query: record.query, budget, format }
    : { repo: record.repo, query: record.query, budget, format, ref };
}

function responseBody(
  output: PackOutput,
  format: PackFormat,
  repo: GithubRepo,
  cached: boolean,
  timing: RequestTiming,
  sample = false,
) {
  const result = { ...output.result };
  delete result.timings;
  return {
    rendered: output.rendered,
    format,
    cached,
    sample,
    repo: { owner: repo.owner, name: repo.repo, ref: repo.ref, subpath: repo.subpath },
    result,
    timing,
  };
}

function requestTiming(deps: HandlerDeps, started: number, parseMs: number): RequestTiming {
  return { handlerMs: Math.max(0, deps.now() - started), parseMs };
}

function kvStore(env: WorkerBindings): CounterStore {
  return {
    get: (key) => env.CTXPACK_META.get(key),
    put: (key, value, expirationTtl) => env.CTXPACK_META.put(key, value, { expirationTtl }),
  };
}

function clientKey(request: Request): string {
  const ip = request.headers.get("cf-connecting-ip") ?? "";
  return /^[A-Za-z0-9:.]{3,64}$/.test(ip) ? ip : "local";
}

async function readJson(env: WorkerBindings, key: string): Promise<unknown> {
  const object = await env.CTXPACK_BLOBS.get(key);
  if (!object) return undefined;
  try {
    return JSON.parse(await object.text());
  } catch {
    return undefined;
  }
}

function readHash(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return undefined;
    const hash = (parsed as { archiveHash?: unknown }).archiveHash;
    return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) ? hash : undefined;
  } catch {
    return undefined;
  }
}

function readStoredFiles(value: unknown): SourceFile[] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files)) return undefined;
  const out: SourceFile[] = [];
  for (const file of files) {
    if (!file || typeof file !== "object") return undefined;
    const path = (file as { path?: unknown }).path;
    const text = (file as { text?: unknown }).text;
    if (typeof path !== "string" || typeof text !== "string") return undefined;
    if (path.length > 500 || text.length > LIMITS.workerMaxFileBytes) return undefined;
    out.push({ path, text });
  }
  return out.length > LIMITS.workerMaxFiles ? undefined : out;
}

function isPackOutput(value: unknown): value is PackOutput {
  if (!value || typeof value !== "object") return false;
  const record = value as { rendered?: unknown; result?: { version?: unknown } };
  return typeof record.rendered === "string" && record.result?.version === 1;
}

function statusFor(code: string): number {
  if (code === "INVALID_ARGUMENT") return 400;
  if (code === "LIMIT") return 413;
  if (code === "RATE_LIMIT") return 429;
  if (code === "GITHUB") return 502;
  return 500;
}

function json(body: unknown, status: number, extra?: Record<string, string>): Response {
  return Response.json(body, {
    status,
    headers: { ...cors(), "cache-control": "no-store", ...extra },
  });
}

function jsonError(
  status: number,
  code: string,
  message: string,
  extra?: Record<string, string>,
): Response {
  return json({ error: { code, message } }, status, extra);
}

function cors(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
}

function rateHeaders(limit: { limit: number; remaining: number }): Record<string, string> {
  return {
    "x-ratelimit-limit": String(limit.limit),
    "x-ratelimit-remaining": String(limit.remaining),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ service: "ctxpack", ...fields }));
}
