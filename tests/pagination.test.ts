import { describe, it, expect } from 'vitest';
import { iterateWindows } from '../src/downloader/pagination.js';
import { RateLimiter } from '../src/bybit/rateLimiter.js';
import type { BybitClient } from '../src/bybit/client.js';
import type { BybitKlineResult } from '../src/bybit/types.js';

const step = 5 * 60_000;
const dataStart = 1700000000000 - (1700000000000 % step);

/** Fake client that synthesizes a contiguous 5m history and returns newest-first rows. */
function makeFakeClient(historyCandles: number): BybitClient {
  const limiter = new RateLimiter({ maxRequestsPerSecond: 1000, maxConcurrent: 1, adaptive: false });
  let requests = 0;
  const client = {
    limiter,
    async get(_endpoint: string, params: Record<string, string | number>): Promise<BybitKlineResult> {
      requests++;
      const start = Number(params.start);
      const end = Number(params.end);
      const rows: string[][] = [];
      for (let i = 0; i < historyCandles; i++) {
        const ts = dataStart + i * step;
        if (ts >= start && ts <= end) {
          rows.push([String(ts), '1', '2', '0.5', '1.5', '10', '0']);
        }
      }
      rows.reverse(); // Bybit returns newest-first
      return { category: 'linear', symbol: String(params.symbol), list: rows };
    },
    get requestCount() {
      return requests;
    },
  };
  return client as unknown as BybitClient;
}

describe('iterateWindows pagination', () => {
  it('retrieves the full contiguous history across multiple pages', async () => {
    const M = 25;
    const client = makeFakeClient(M);
    const all: number[] = [];
    let pages = 0;
    for await (const page of iterateWindows(client, {
      symbol: 'BTCUSDT',
      timeframe: '5m',
      start: dataStart,
      end: dataStart + (M - 1) * step,
      pageLimit: 10,
    })) {
      pages++;
      all.push(...page.candles.map((c) => c.timestamp));
    }

    expect(pages).toBe(3); // ceil(25 / 10)
    expect(all).toHaveLength(M);
    // Strictly ascending and contiguous.
    for (let i = 0; i < M; i++) expect(all[i]).toBe(dataStart + i * step);
  });

  it('skips empty leading windows before history begins', async () => {
    const M = 5;
    const client = makeFakeClient(M);
    const all: number[] = [];
    // Start 20 candles before the data actually begins.
    for await (const page of iterateWindows(client, {
      symbol: 'BTCUSDT',
      timeframe: '5m',
      start: dataStart - 20 * step,
      end: dataStart + (M - 1) * step,
      pageLimit: 10,
    })) {
      all.push(...page.candles.map((c) => c.timestamp));
    }
    expect(all).toHaveLength(M);
    expect(all[0]).toBe(dataStart);
  });
});
