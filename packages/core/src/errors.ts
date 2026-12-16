export type CtxpackCode =
  "INVALID_ARGUMENT" | "LIMIT" | "PARSE" | "IO" | "GITHUB" | "RATE_LIMIT" | "INTERNAL";

export class CtxpackError extends Error {
  readonly code: CtxpackCode;

  constructor(code: CtxpackCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CtxpackError";
    this.code = code;
  }
}

export function isCtxpackError(error: unknown): error is CtxpackError {
  return error instanceof CtxpackError;
}
