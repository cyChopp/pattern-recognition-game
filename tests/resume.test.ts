import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bybit-resume-'));
process.env.DATA_DIR = tmp;
process.env.FLUSH_EVERY = '15'; // force a checkpoint after ~15 candles

const { downloadDataset } = await import('../src/downloader/historical.js');
const { readAllCandles } = await import('../src/storage/parquet.js');
const { loadDatasetMeta } = await import('../src/storage/metadata.js');
import type { Candle, ContractInfo } from '../src/core/types.js';
import type { MarketDataProvider } from '../src/provider/MarketDataProvider.js';

const step = 5 * 60_000;
const E = Date.UTC(2023, 0, 1); // earliest
const N = 100;
const L = E + (N - 1) * step; // latest

function fullHistory(): Candle[] {
  return Array.from({ length: N }, (_, i) => ({
    timestamp: E + i * step,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 10,
  }));
}

/** Provider streaming the synthetic history in fixed-size pages, honoring startTime. */
function makeProvider(pageSize: number, throwAfterPages?: number): MarketDataProvider {
  const history = fullHistory();
  return {
    name: 'fake',
    async getHistoricalCandles() {
      return [];
    },
    async *streamHistoricalCandles(params) {
      const inRange = history.filter(
        (c) => c.timestamp >= params.startTime && c.timestamp <= params.endTime,
      );
      let pages = 0;
      for (let i = 0; i < inRange.length; i += pageSize) {
        if (throwAfterPages != null && pages >= throwAfterPages) {
          throw new Error('simulated interruption');
        }
        const slice = inRange.slice(i, i + pageSize);
        pages++;
        yield {
          candles: slice,
          windowStart: slice[0]!.timestamp,
          windowEnd: slice[slice.length - 1]!.timestamp,
        };
      }
    },
  };
}

const info: ContractInfo = {
  symbol: 'BTCUSDT',
  exists: true,
  tradable: true,
  isLinear: true,
  isPerpetual: true,
  baseCoin: 'BTC',
  quoteCoin: 'USDT',
  settleCoin: 'USDT',
  contractType: 'LinearPerpetual',
  status: 'Trading',
  launchTime: E,
};

const discover = async () => ({ earliestAvailable: E, latestAvailable: L });
const client = {} as any;

describe('resume', () => {
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('resumes an interrupted download from the last checkpoint without duplicating', async () => {
    // Run 1: interrupt after 3 pages of 10 → 30 fetched, but only flushed batches persist.
    await expect(
      downloadDataset(
        { client, provider: makeProvider(10, 3), discover },
        'BTCUSDT',
        '5m',
        info,
        { mode: 'download' },
      ),
    ).rejects.toThrow(/interruption/);

    const meta1 = loadDatasetMeta('BTCUSDT', '5m')!;
    expect(meta1.status).toBe('error');
    expect(meta1.latestDownloaded).not.toBeNull();
    const stored1 = await readAllCandles('BTCUSDT', '5m');
    expect(stored1.length).toBeGreaterThan(0);
    expect(stored1.length).toBeLessThan(N);

    // Run 2: full provider, resumes from latestDownloaded + step.
    const meta2 = await downloadDataset(
      { client, provider: makeProvider(10), discover },
      'BTCUSDT',
      '5m',
      info,
      { mode: 'download' },
    );
    expect(meta2.status).toBe('complete');

    const all = await readAllCandles('BTCUSDT', '5m');
    // Exactly N contiguous candles, no duplicates, no gaps.
    expect(all).toHaveLength(N);
    const ts = all.map((c) => c.timestamp);
    expect(new Set(ts).size).toBe(N);
    for (let i = 0; i < N; i++) expect(ts[i]).toBe(E + i * step);
  });

  it('running an already-complete dataset again adds nothing', async () => {
    const meta = await downloadDataset(
      { client, provider: makeProvider(10), discover },
      'BTCUSDT',
      '5m',
      info,
      { mode: 'update' },
    );
    expect(meta.status).toBe('complete');
    const all = await readAllCandles('BTCUSDT', '5m');
    expect(all).toHaveLength(N); // unchanged, no duplicates
  });
});
