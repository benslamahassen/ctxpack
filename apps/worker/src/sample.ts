import type { GithubRepo, PackFormat, PackOutput, PackResult } from "@ctxpack/core";
import raw from "./sample-pack.json" with { type: "json" };

export const SAMPLE_OWNER = "sindresorhus";
export const SAMPLE_REPO = "ky";
export const SAMPLE_QUERY = "add retry to the http client";
export const SAMPLE_BUDGET = 8000;
export const SAMPLE_FORMAT: PackFormat = "markdown";

export const LIVE_PACK_OFF =
  'Live packing is off on this demo. To pack a repository, run locally via CLI: pnpm exec ctxpack . --query "your task" --budget 32k';

export const PACK_CACHE_KEY_VERSION = 2;

interface SampleFile {
  kyCommit: string;
  rendered: string;
  result: PackResult;
}

const sample = raw as SampleFile;

export function isSampleRequest(
  repo: GithubRepo,
  query: string,
  budget: number,
  format: PackFormat,
): boolean {
  return (
    repo.owner.toLowerCase() === SAMPLE_OWNER &&
    repo.repo.toLowerCase() === SAMPLE_REPO &&
    repo.ref === null &&
    normalizeSubpath(repo.subpath) === "" &&
    query.trim() === SAMPLE_QUERY &&
    budget === SAMPLE_BUDGET &&
    format === SAMPLE_FORMAT
  );
}

export function sampleOutput(): PackOutput {
  const result: PackResult = { ...sample.result };
  delete result.timings;
  return { rendered: sample.rendered, result };
}

export function normalizeSubpath(subpath: string | null): string {
  if (!subpath) return "";
  const trimmed = subpath.replace(/^\.\/+/, "").replace(/\/+$/, "");
  return trimmed === "." ? "" : trimmed;
}
