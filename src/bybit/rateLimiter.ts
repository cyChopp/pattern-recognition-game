import { sleep } from '../util/time.js';
import { logger } from '../util/logger.js';

/**
 * A single GLOBAL request limiter shared by every worker.
 *
 * Two guarantees:
 *  1. Request STARTS are spaced by at least `minIntervalMs = 1000 / maxRps`
 *     (a leaky bucket serialized through a promise chain), so the aggregate
 *     rate never exceeds the configured maximum regardless of concurrency.
 *  2. At most `maxConcurrent` requests may be in flight at once.
 *
 * Adaptive throttling adds extra spacing when Bybit's rate-limit headers show
 * the endpoint quota getting low, and a global cooldown pauses ALL callers.
 */
export class RateLimiter {
  private readonly minIntervalMs: number;
  private readonly maxConcurrent: number;
  private readonly adaptive: boolean;

  private chain: Promise<void> = Promise.resolve();
  private lastStart = 0;
  private extraDelayMs = 0;
  private inFlight = 0;
  private waiters: Array<() => void> = [];

  private cooldownUntil = 0;

  // Lightweight stats for the CLI rate-limit readout.
  private recentStarts: number[] = [];
  private lastLimit = 0;
  private lastRemaining = 0;

  constructor(opts: { maxRequestsPerSecond: number; maxConcurrent: number; adaptive: boolean }) {
    this.minIntervalMs = 1000 / Math.max(opts.maxRequestsPerSecond, 0.001);
    this.maxConcurrent = Math.max(1, opts.maxConcurrent);
    this.adaptive = opts.adaptive;
  }

  /**
   * Acquire a slot. Resolves once it is safe to send a request AND a
   * concurrency slot is free. Caller MUST call the returned release().
   */
  async acquire(): Promise<() => void> {
    await this.acquireConcurrency();
    await this.acquirePace();
    return () => this.releaseConcurrency();
  }

  /** Serialize pacing decisions so all callers respect one shared clock. */
  private acquirePace(): Promise<void> {
    const run = this.chain.then(async () => {
      // Honor any active global cooldown first.
      for (;;) {
        const now = Date.now();
        if (now >= this.cooldownUntil) break;
        await sleep(this.cooldownUntil - now);
      }
      const now = Date.now();
      const earliest = this.lastStart + this.minIntervalMs + this.extraDelayMs;
      const wait = Math.max(0, earliest - now);
      if (wait > 0) await sleep(wait);
      this.lastStart = Date.now();
      this.recentStarts.push(this.lastStart);
      const cutoff = this.lastStart - 5000;
      this.recentStarts = this.recentStarts.filter((t) => t >= cutoff);
    });
    // Keep the chain from rejecting; each link swallows its own error.
    this.chain = run.catch(() => undefined);
    return run;
  }

  private acquireConcurrency(): Promise<void> {
    if (this.inFlight < this.maxConcurrent) {
      this.inFlight++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.waiters.push(() => {
        this.inFlight++;
        resolve();
      });
    });
  }

  private releaseConcurrency(): void {
    this.inFlight--;
    const next = this.waiters.shift();
    if (next) next();
  }

  /**
   * Feed Bybit rate-limit headers back in after each response so we can slow
   * down BEFORE hitting a hard limit.
   */
  observeHeaders(limit: number | null, remaining: number | null): void {
    if (limit != null) this.lastLimit = limit;
    if (remaining != null) this.lastRemaining = remaining;
    if (!this.adaptive || limit == null || remaining == null || limit <= 0) return;

    const ratio = remaining / limit;
    let extra = 0;
    if (ratio < 0.1) extra = 2000;
    else if (ratio < 0.25) extra = 1000;
    else if (ratio < 0.5) extra = 500;
    if (extra !== this.extraDelayMs) {
      this.extraDelayMs = extra;
      if (extra > 0) logger.debug(`adaptive throttle: +${extra}ms (remaining ${remaining}/${limit})`);
    }
  }

  /** Pause every caller for `ms` (used for 403 IP cooldown and 429 backoff). */
  startCooldown(ms: number): void {
    const until = Date.now() + ms;
    if (until > this.cooldownUntil) this.cooldownUntil = until;
  }

  /** Approximate requests-per-second over the trailing 5s window. */
  currentRate(): number {
    const now = Date.now();
    const recent = this.recentStarts.filter((t) => t >= now - 5000);
    return recent.length / 5;
  }

  snapshot(): { rate: number; limit: number; remaining: number; extraDelayMs: number } {
    return {
      rate: this.currentRate(),
      limit: this.lastLimit,
      remaining: this.lastRemaining,
      extraDelayMs: this.extraDelayMs,
    };
  }
}
