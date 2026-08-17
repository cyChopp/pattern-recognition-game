import { sleep } from '../util/time.js';
import { logger } from '../util/logger.js';
import { getSettings } from '../config/settings.js';
import type { RateLimiter } from '../bybit/rateLimiter.js';
import {
  BybitApiError,
  IpLimitError,
  RateLimitError,
  TransientError,
} from '../core/errors.js';

/** Backoff schedule (ms) applied on successive endpoint rate-limit responses. */
const RATE_LIMIT_BACKOFF = [5_000, 15_000, 30_000, 60_000, 120_000];

export type RetryEvent =
  | { type: 'transient'; attempt: number; delayMs: number; message: string }
  | { type: 'rate-backoff'; attempt: number; delayMs: number; message: string }
  | { type: 'ip-cooldown'; attempt: number; delayMs: number; message: string };

export type RetryOptions = {
  /** Max attempts for transient/rate-limit failures before giving up. */
  maxAttempts?: number;
  /** Max number of full IP-limit cooldowns to endure before giving up. */
  maxIpCooldowns?: number;
  /** Shared limiter — an IP cooldown pauses ALL callers through it. */
  limiter?: RateLimiter;
  /** Cooldown duration for a 403 IP limit (defaults to settings). */
  cooldownMs?: number;
  onEvent?: (e: RetryEvent) => void;
  /** Injectable sleep, mainly for deterministic tests. */
  sleepFn?: (ms: number) => Promise<void>;
};

/**
 * Execute `fn` with rate-limit-aware retries.
 *
 *  - {@link BybitApiError}  → not retryable, thrown immediately.
 *  - {@link RateLimitError} → escalating backoff (5s→15s→…→120s).
 *  - {@link TransientError} → exponential backoff with jitter (cap 60s).
 *  - {@link IpLimitError}   → trigger a GLOBAL cooldown that pauses every
 *                             caller, wait ≥10 min, then resume cautiously.
 *
 * Every retry re-invokes `fn`, whose request re-enters the global rate
 * limiter — so retries never bypass pacing.
 */
export async function retry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 8;
  const maxIpCooldowns = opts.maxIpCooldowns ?? 3;
  const cooldownMs = opts.cooldownMs ?? getSettings().cooldownOnIpLimitMs;
  const doSleep = opts.sleepFn ?? sleep;

  let attempt = 0; // counts transient failures
  let rateAttempt = 0; // counts rate-limit failures
  let ipCooldowns = 0;

  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof BybitApiError) throw err;

      if (err instanceof IpLimitError) {
        ipCooldowns++;
        if (ipCooldowns > maxIpCooldowns) {
          throw new Error(`IP limit persisted after ${maxIpCooldowns} cooldowns: ${err.message}`);
        }
        // Pause ALL workers sharing the limiter, then wait out the cooldown.
        opts.limiter?.startCooldown(cooldownMs);
        opts.onEvent?.({ type: 'ip-cooldown', attempt: ipCooldowns, delayMs: cooldownMs, message: err.message });
        logger.warn(`403 IP limit — entering ${Math.round(cooldownMs / 60000)}min cooldown`);
        await doSleep(cooldownMs);
        continue;
      }

      if (err instanceof RateLimitError) {
        rateAttempt++;
        if (rateAttempt > maxAttempts) throw err;
        const delay = RATE_LIMIT_BACKOFF[Math.min(rateAttempt - 1, RATE_LIMIT_BACKOFF.length - 1)]!;
        opts.limiter?.startCooldown(delay);
        opts.onEvent?.({ type: 'rate-backoff', attempt: rateAttempt, delayMs: delay, message: err.message });
        logger.warn(`429/rate limit — backoff ${delay / 1000}s (attempt ${rateAttempt})`);
        await doSleep(delay);
        continue;
      }

      if (err instanceof TransientError) {
        attempt++;
        if (attempt > maxAttempts) throw err;
        const base = Math.min(1000 * 2 ** (attempt - 1), 60_000);
        const delay = base + Math.floor(Math.random() * 500);
        opts.onEvent?.({ type: 'transient', attempt, delayMs: delay, message: err.message });
        logger.debug(`transient error — retry in ${delay}ms (attempt ${attempt}): ${err.message}`);
        await doSleep(delay);
        continue;
      }

      throw err; // unknown error type — do not retry
    }
  }
}
