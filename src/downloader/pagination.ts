import { BybitClient } from '../bybit/client.js';
import { fetchKlinePage } from '../bybit/klines.js';
import type { Candle, Timeframe } from '../core/types.js';
import { alignDown, intervalMs } from '../core/timeframe.js';

export type WindowParams = {
  symbol: string;
  timeframe: Timeframe;
  start: number; // inclusive, epoch ms
  end: number; // inclusive, epoch ms
  pageLimit: number;
};

/**
 * Stream a historical range as successive forward windows, oldest → newest.
 *
 * Each window is sized to hold at most `pageLimit` candles so Bybit's
 * "latest N within range" behavior never drops earlier candles. The cursor
 * advances by the full window every step, so empty leading windows (before the
 * first candle exists) are skipped without refetching, and only one page lives
 * in memory at a time.
 */
export async function* iterateWindows(
  client: BybitClient,
  params: WindowParams,
): AsyncGenerator<{ candles: Candle[]; windowStart: number; windowEnd: number }> {
  const step = intervalMs(params.timeframe);
  const last = params.end;
  let cursor = alignDown(params.start, params.timeframe);

  while (cursor <= last) {
    const windowEnd = Math.min(cursor + step * (params.pageLimit - 1), last);
    const candles = await fetchKlinePage(client, {
      symbol: params.symbol,
      timeframe: params.timeframe,
      start: cursor,
      end: windowEnd,
      limit: params.pageLimit,
    });
    // Guard against any stray out-of-window rows before yielding.
    const inWindow = candles.filter((c) => c.timestamp >= cursor && c.timestamp <= windowEnd);
    yield { candles: inWindow, windowStart: cursor, windowEnd };
    cursor = windowEnd + step;
  }
}
