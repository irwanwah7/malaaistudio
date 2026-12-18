import { TooManyRequestsError } from '../helpers.ts';
import type { Clock } from './contracts.ts';
import { systemClock } from './contracts.ts';

interface AttemptBucket {
  count: number;
  resetAt: number;
}

/**
 * Single-responsibility in-memory sliding window rate limiter for login identifiers.
 */
export class LoginRateLimiter {
  private readonly buckets = new Map<string, AttemptBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxBucketCount: number;
  private readonly clock: Clock;

  constructor(
    maxAttempts = 10,
    windowMs = 5 * 60 * 1000,
    maxBucketCount = 500,
    clock: Clock = systemClock
  ) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.maxBucketCount = maxBucketCount;
    this.clock = clock;
  }

  private pruneExpired(nowMs: number): void {
    if (this.buckets.size <= this.maxBucketCount) return;
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= nowMs) {
        this.buckets.delete(key);
      }
    }
  }

  assertAllowed(rateKey: string): void {
    const nowMs = this.clock.nowMs();
    this.pruneExpired(nowMs);
    const bucket = this.buckets.get(rateKey);
    if (bucket && bucket.resetAt > nowMs && bucket.count >= this.maxAttempts) {
      throw new TooManyRequestsError(
        'Terlalu banyak percobaan masuk. Silakan tunggu beberapa menit lalu coba lagi.'
      );
    }
  }

  recordFailure(rateKey: string): void {
    const nowMs = this.clock.nowMs();
    const existing = this.buckets.get(rateKey);
    if (!existing || existing.resetAt <= nowMs) {
      this.buckets.set(rateKey, { count: 1, resetAt: nowMs + this.windowMs });
      return;
    }
    existing.count += 1;
  }

  clear(rateKey: string): void {
    this.buckets.delete(rateKey);
  }
}

export const loginRateLimiter = new LoginRateLimiter();
