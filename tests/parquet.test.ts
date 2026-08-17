import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bybit-parquet-'));
process.env.DATA_DIR = tmp;

const { mergeCandles, readPartitionFile, readAllCandles } = await import('../src/storage/parquet.js');
const { partitionPath } = await import('../src/storage/partitions.js');
import type { Candle } from '../src/core/types.js';

const step = 5 * 60_000;
const y2021 = Date.UTC(2021, 0, 1); // Jan 1 2021 UTC
const y2022 = Date.UTC(2022, 0, 1);

function mk(ts: number, close = 1.5): Candle {
  return { timestamp: ts, open: 1, high: 2, low: 0.5, close, volume: 10 };
}

describe('Parquet storage', () => {
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('writes and reads candles round-trip, partitioned by year', async () => {
    const candles = [mk(y2021), mk(y2021 + step), mk(y2022), mk(y2022 + step)];
    const { years, added } = await mergeCandles('BTCUSDT', '5m', candles);
    expect(years.sort()).toEqual([2021, 2022]);
    expect(added).toBe(4);

    const back2021 = await readPartitionFile(partitionPath('BTCUSDT', '5m', 2021));
    expect(back2021.map((c) => c.timestamp)).toEqual([y2021, y2021 + step]);
    expect(back2021[0]).toEqual(mk(y2021));

    const all = await readAllCandles('BTCUSDT', '5m');
    expect(all).toHaveLength(4);
  });

  it('merges idempotently: re-writing the same candles adds nothing', async () => {
    const candles = [mk(y2021), mk(y2021 + step)];
    const { added } = await mergeCandles('BTCUSDT', '5m', candles);
    expect(added).toBe(0); // already stored
    const all = await readAllCandles('BTCUSDT', '5m');
    expect(all).toHaveLength(4); // unchanged
  });

  it('updates an existing timestamp in place without duplicating', async () => {
    await mergeCandles('BTCUSDT', '5m', [mk(y2021, 999)]);
    const back = await readPartitionFile(partitionPath('BTCUSDT', '5m', 2021));
    expect(back).toHaveLength(2);
    expect(back[0]!.close).toBe(999);
  });
});
