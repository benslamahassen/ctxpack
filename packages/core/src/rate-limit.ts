export interface CounterStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, expirationTtl: number): Promise<void>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  limit: number;
}

export async function rateLimit(
  store: CounterStore,
  key: string,
  limit: number,
  windowSec: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const windowId = Math.floor(now / 1000 / windowSec);
  const bucket = `rl:${key}:${windowId}`;
  const raw = await store.get(bucket);
  const parsed = raw === null ? 0 : Number.parseInt(raw, 10);
  const count = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  if (count >= limit) {
    const elapsed = Math.floor(now / 1000) % windowSec;
    return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, windowSec - elapsed), limit };
  }
  await store.put(bucket, String(count + 1), Math.max(60, windowSec * 2));
  return { allowed: true, remaining: Math.max(0, limit - count - 1), retryAfterSec: 0, limit };
}
