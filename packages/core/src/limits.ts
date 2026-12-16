export const LIMITS = {
  maxQueryChars: 2_000,
  maxBudget: 200_000,
  minBudget: 1,
  cliMaxFiles: 8_000,
  cliMaxFileBytes: 512 * 1024,
  cliMaxTotalBytes: 64 * 1024 * 1024,
  workerMaxArchiveBytes: 8 * 1024 * 1024,
  workerMaxUncompressedBytes: 16 * 1024 * 1024,
  workerMaxFiles: 800,
  workerMaxFileBytes: 200 * 1024,
  workerMaxTotalBytes: 6 * 1024 * 1024,
  workerRateLimit: 8,
  workerRateWindowSec: 600,
  maxWarnings: 30,
  maxReferencesPerFile: 4_000,
  maxBodyChars: 200_000,
  maxSignatureChars: 500,
  maxDocChars: 1_500,
  workerCacheTtlSec: 600,
  workerImmutableTtlSec: 7 * 24 * 60 * 60,
  workerBodyBytes: 16 * 1024,
} as const;

export const TOKEN_COUNTER = "estimate-v1";
export const EXTRACT_VERSION = 1;
export const RANK_VERSION = 1;
export const PACK_VERSION = 1;

export const RANK_PARAMS = {
  bm25K1: 1.2,
  bm25B: 0.75,
  weightBm25: 0.75,
  weightGraph: 0.25,
  weightBm25WithEmbed: 0.6,
  weightGraphWithEmbed: 0.25,
  weightEmbed: 0.15,
  fileBm25Mix: 0.35,
  graphDecay: 0.65,
  graphMaxDepth: 3,
  graphSeeds: 8,
  fullScoreRatio: 0.55,
  eagerFull: 5,
  maxFullBodies: 12,
  exportBoost: 0.02,
  maxOutlinesPerFile: 40,
} as const;
