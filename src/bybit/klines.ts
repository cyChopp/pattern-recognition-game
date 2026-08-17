import { BybitClient } from './client.js';
import type { BybitKlineResult } from './types.js';
import type { Candle, Timeframe } from '../core/types.js';
import { toBybitInterval } from '../core/timeframe.js';
import { retry } from '../downloader/retry.js';

export type KlineRequest = {
  symbol: string;
  timeframe: Timeframe;
  start: number; // inclusive, epoch ms
  end: number; // inclusive, epoch ms
  limit: number;
};

/**
 * Fetch one page of klines and NORMALIZE it.
 *
 * Bybit returns rows newest-first as string arrays:
 *   [startTime, open, high, low, close, volume, turnover]
 * This converts them to typed {@link Candle} objects sorted oldest → newest.
 * It performs no validation beyond parsing; validation is a separate stage.
 */
export async function fetchKlinePage(
  client: BybitClient,
  req: KlineRequest,
): Promise<Candle[]> {
  const result = await retry(
    () =>
      client.get<BybitKlineResult>('/v5/market/kline', {
        category: 'linear',
        symbol: req.symbol,
        interval: toBybitInterval(req.timeframe),
        start: req.start,
        end: req.end,
        limit: req.limit,
      }),
    { limiter: client.limiter },
  );
  return normalizeKlines(result.list);
}

/**
 * Convert Bybit's raw string rows into typed candles ordered oldest → newest.
 * Exported for direct unit testing of the reverse-chronological normalization.
 */
export function normalizeKlines(list: string[][]): Candle[] {
  const candles: Candle[] = [];
  for (const row of list) {
    if (row.length < 6) continue;
    candles.push({
      timestamp: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    });
  }
  candles.sort((a, b) => a.timestamp - b.timestamp);
  return candles;
}
