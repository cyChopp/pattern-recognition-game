import { describe, it, expect, vi } from 'vitest';
import { retry } from '../src/downloader/retry.js';
import { BybitApiError, IpLimitError, RateLimitError, TransientError } from '../src/core/errors.js';

const noSleep = async () => {};

describe('retry', () => {
  it('retries transient errors then succeeds', async () => {
    let calls = 0;
    const result = await retry(
      async () => {
        calls++;
        if (calls < 3) throw new TransientError('boom');
        return 'ok';
      },
      { sleepFn: noSleep },
    );
    expect(result).toBe('ok');
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable Bybit API errors', async () => {
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls++;
          throw new BybitApiError(10001, 'bad param');
        },
        { sleepFn: noSleep },
      ),
    ).rejects.toBeInstanceOf(BybitApiError);
    expect(calls).toBe(1);
  });

  it('backs off on rate-limit errors then succeeds', async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await retry(
      async () => {
        calls++;
        if (calls < 3) throw new RateLimitError('429');
        return 'done';
      },
      { sleepFn: async (ms) => void delays.push(ms) },
    );
    expect(result).toBe('done');
    // Escalating schedule: 5s then 15s.
    expect(delays).toEqual([5000, 15000]);
  });

  it('enters cooldown on IP limit and gives up after maxIpCooldowns', async () => {
    const limiter = { startCooldown: vi.fn() } as any;
    let calls = 0;
    await expect(
      retry(
        async () => {
          calls++;
          throw new IpLimitError();
        },
        { sleepFn: noSleep, limiter, maxIpCooldowns: 2, cooldownMs: 600000 },
      ),
    ).rejects.toThrow(/IP limit persisted/);
    expect(limiter.startCooldown).toHaveBeenCalledWith(600000);
    expect(calls).toBe(3); // 2 cooldowns endured, 3rd occurrence gives up
  });
});
