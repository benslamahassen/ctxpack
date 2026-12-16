import { CtxpackError } from "./errors.js";
import { LIMITS, TOKEN_COUNTER } from "./limits.js";

/**
 * Deterministic token estimate shared by the CLI and Workers.
 * Words cost ceil(length/4), numbers ceil(length/3), every other
 * non-space rune costs 1, and a newline group costs 1.
 * It is not tiktoken. Benchmarks record the error against cl100k_base.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  let tokens = 0;
  const re = /[A-Za-z]+|[0-9]+|[^\sA-Za-z0-9]|\s+/g;
  for (const match of text.matchAll(re)) {
    const token = match[0] ?? "";
    if (token.trim().length === 0) {
      if (token.includes("\n")) tokens += 1;
      continue;
    }
    if (/^[A-Za-z]+$/.test(token)) tokens += Math.ceil(token.length / 4);
    else if (/^[0-9]+$/.test(token)) tokens += Math.ceil(token.length / 3);
    else tokens += 1;
  }
  return Math.max(1, tokens);
}

export function parseBudget(input: string | number): number {
  const value = typeof input === "number" ? input : parseBudgetString(input);
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new CtxpackError(
      "INVALID_ARGUMENT",
      "Budget must be a positive integer, or a value like 32k",
    );
  }
  if (value < LIMITS.minBudget || value > LIMITS.maxBudget) {
    throw new CtxpackError(
      "INVALID_ARGUMENT",
      `Budget must be between ${LIMITS.minBudget} and ${LIMITS.maxBudget} tokens`,
    );
  }
  return value;
}

function parseBudgetString(input: string): number {
  const trimmed = input.trim();
  const match = /^(\d+(?:\.\d+)?)(k)?$/i.exec(trimmed);
  if (!match) {
    throw new CtxpackError("INVALID_ARGUMENT", `Cannot parse budget "${clipBudget(trimmed)}"`);
  }
  const amount = Number(match[1]);
  const scaled = match[2] ? amount * 1000 : amount;
  return Math.round(scaled);
}

function clipBudget(text: string): string {
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

export function assertQuery(query: string): string {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    throw new CtxpackError("INVALID_ARGUMENT", "Query is empty");
  }
  if (trimmed.length > LIMITS.maxQueryChars) {
    throw new CtxpackError("INVALID_ARGUMENT", `Query exceeds ${LIMITS.maxQueryChars} characters`);
  }
  return trimmed;
}

export { TOKEN_COUNTER };
