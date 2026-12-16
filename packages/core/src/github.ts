import { gunzipCapped, stripTopDirectory, untar, type TarEntry } from "./archive/tar.js";
import { CtxpackError } from "./errors.js";
import { isSafeRelativePath } from "./text.js";

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);
const DOWNLOAD_HOSTS = new Set(["codeload.github.com", "github.com", "www.github.com"]);

export interface GithubRepo {
  owner: string;
  repo: string;
  ref: string | null;
  subpath: string | null;
}

export interface DownloadOptions {
  fetch?: typeof fetch;
  maxArchiveBytes: number;
  maxUncompressedBytes: number;
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  signal?: AbortSignal;
}

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9._/-]{1,200}$/;

export function parseGithubRepo(input: string, refOverride?: string): GithubRepo {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new CtxpackError(
      "INVALID_ARGUMENT",
      "Repository must be an https://github.com/owner/repo URL",
    );
  }
  if (url.protocol !== "https:") {
    throw new CtxpackError("INVALID_ARGUMENT", "Only https GitHub URLs are accepted");
  }
  if (!GITHUB_HOSTS.has(url.hostname)) {
    throw new CtxpackError("INVALID_ARGUMENT", "Only github.com repositories are accepted");
  }
  if (url.username || url.password) {
    throw new CtxpackError("INVALID_ARGUMENT", "Repository URL must not include credentials");
  }
  const parts = url.pathname.split("/").filter((part) => part.length > 0);
  if (parts.length < 2) {
    throw new CtxpackError("INVALID_ARGUMENT", "Repository URL must include an owner and a name");
  }
  const owner = parts[0] ?? "";
  let repo = parts[1] ?? "";
  if (repo.endsWith(".git")) repo = repo.slice(0, -4);
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") {
    throw new CtxpackError("INVALID_ARGUMENT", "Owner or repository name is invalid");
  }
  let ref: string | null = null;
  let subpath: string | null = null;
  const kind = parts[2];
  if (parts.length > 2) {
    if (kind !== "tree" && kind !== "commit") {
      throw new CtxpackError(
        "INVALID_ARGUMENT",
        "Only /tree/<ref> and /commit/<sha> URLs are accepted",
      );
    }
    if (!parts[3]) {
      throw new CtxpackError("INVALID_ARGUMENT", "GitHub URL is missing a ref");
    }
    ref = parts[3];
    if (parts.length > 4) subpath = parts.slice(4).join("/");
  }
  const queryRef = refOverride?.trim() || url.searchParams.get("ref")?.trim() || "";
  if (queryRef) ref = queryRef;
  if (ref !== null && !isSafeRef(ref)) {
    throw new CtxpackError("INVALID_ARGUMENT", "Git ref contains unsupported characters");
  }
  if (subpath !== null && !isSafeRelativePath(subpath)) {
    throw new CtxpackError("INVALID_ARGUMENT", "Subpath is invalid");
  }
  return { owner, repo, ref, subpath };
}

export function isImmutableRef(ref: string | null): boolean {
  return ref !== null && /^[0-9a-f]{40}$/i.test(ref);
}

export async function downloadGithubRepo(
  repo: GithubRepo,
  options: DownloadOptions,
): Promise<TarEntry[]> {
  const fetcher = options.fetch ?? fetch;
  const ref = repo.ref ?? "HEAD";
  const url = `https://codeload.github.com/${repo.owner}/${repo.repo}/tar.gz/${encodeRef(ref)}`;
  const response = await fetchGithub(url, fetcher, options.signal);
  if (response.status === 404) {
    throw new CtxpackError(
      "GITHUB",
      "Repository or ref was not found. Private repositories are not fetched.",
    );
  }
  if (response.status === 403 || response.status === 429) {
    throw new CtxpackError("GITHUB", "GitHub refused the archive download");
  }
  if (!response.ok) {
    throw new CtxpackError(
      "GITHUB",
      `GitHub archive request failed with status ${response.status}`,
    );
  }
  const compressed = await readCapped(response, options.maxArchiveBytes);
  const uncompressed = await gunzipCapped(compressed, options.maxUncompressedBytes);
  const entries = untar(uncompressed, {
    maxFiles: options.maxFiles,
    maxFileBytes: options.maxFileBytes,
    maxTotalBytes: options.maxTotalBytes,
  });
  return stripTopDirectory(entries);
}

async function fetchGithub(
  url: string,
  fetcher: typeof fetch,
  signal: AbortSignal | undefined,
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 3; hop++) {
    assertDownloadUrl(current);
    const response = await fetcher(current, {
      method: "GET",
      redirect: "manual",
      headers: {
        "user-agent": "ctxpack/0.1.0 (+https://github.com/benslamahassen/ctxpack)",
        accept: "application/gzip",
      },
      ...(signal ? { signal } : {}),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new CtxpackError("GITHUB", "GitHub redirect is missing a location");
      const next = new URL(location, current);
      if (next.username || next.password) {
        throw new CtxpackError("GITHUB", "Refusing a redirect that includes credentials");
      }
      current = next.toString();
      continue;
    }
    return response;
  }
  throw new CtxpackError("GITHUB", "Too many redirects while downloading the archive");
}

function assertDownloadUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CtxpackError("GITHUB", "Download URL is invalid");
  }
  if (url.protocol !== "https:" || !DOWNLOAD_HOSTS.has(url.hostname)) {
    throw new CtxpackError("GITHUB", "Refusing to fetch from a non-GitHub host");
  }
}

async function readCapped(response: Response, max: number): Promise<Uint8Array> {
  const declared = response.headers.get("content-length");
  if (declared && Number(declared) > max) {
    throw new CtxpackError("LIMIT", "Repository archive exceeds the compressed size cap");
  }
  if (!response.body) throw new CtxpackError("GITHUB", "GitHub returned an empty archive");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    total += step.value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new CtxpackError("LIMIT", "Repository archive exceeds the compressed size cap");
    }
    chunks.push(step.value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function encodeRef(ref: string): string {
  return ref
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function isSafeRef(ref: string): boolean {
  if (!REF_RE.test(ref)) return false;
  if (ref.includes("..") || ref.includes("//") || ref.startsWith("/") || ref.endsWith("/"))
    return false;
  if (ref.startsWith("-")) return false;
  return true;
}
