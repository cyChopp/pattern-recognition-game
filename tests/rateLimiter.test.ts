import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../src/bybit/rateLimiter.js';

describe('RateLimiter', () => {
  it('never exceeds the configured request rate across concurrent callers', async () => {
    const rps = 20; // 50ms min interval — fast enough for a test, still measurable
    const limiter = new RateLimiter({ maxRequestsPerSecond: rps, maxConcurrent: 2, adaptive: false });
    const n = 8;
    const start = Date.now();

    await Promise.all(
      Array.from({ length: n }, async () => {
        const release = await limiter.acquire();
        release();
      }),
    );

    const elapsed = Date.now() - start;
    const minExpected = ((n - 1) * 1000) / rps; // spacing between starts
    // Allow small scheduler slack below the theoretical minimum.
    expect(elapsed).toBeGreaterThanOrEqual(minExpected - 15);
  });

  it('caps in-flight requests at maxConcurrent', async () => {
    const limiter = new RateLimiter({ maxRequestsPerSecond: 1000, maxConcurrent: 1, adaptive: false });
    let inFlight = 0;
    let peak = 0;

    await Promise.all(
      Array.from({ length: 5 }, async () => {
        const release = await limiter.acquire();
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 10));
        inFlight--;
        release();
      }),
    );

    expect(peak).toBe(1);
  });

  it('adds extra delay when the endpoint quota is low', () => {
    const limiter = new RateLimiter({ maxRequestsPerSecond: 2, maxConcurrent: 1, adaptive: true });
    limiter.observeHeaders(100, 5); // 5% remaining
    expect(limiter.snapshot().extraDelayMs).toBe(2000);
    limiter.observeHeaders(100, 90); // healthy
    expect(limiter.snapshot().extraDelayMs).toBe(0);
  });
});
