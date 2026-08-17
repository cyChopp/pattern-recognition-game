import { BybitClient } from '../bybit/client.js';
import { fetchKlinePage } from '../bybit/klines.js';
import type { Timeframe } from '../core/types.js';
import { alignDown, intervalMs, lastClosedOpen } from '../core/timeframe.js';
import { getSettings } from '../config/settings.js';

export type RangeDiscovery = {
  earliestAvailable: number | null;
  latestAvailable: number;
};

/**
 * Discover the earliest available candle for a symbol+timeframe efficiently.
 *
 * The contract `launchTime` is a reliable lower bound: the first candle can
 * never precede it. We scan forward from the aligned launch time in
 * page-sized windows and return the first candle actually returned by Bybit.
 * In practice the first window already contains data, so this costs ~1 request
 * — no blind scanning from 1970.
 */
export async function discoverEarliest(
  client: BybitClient,
  symbol: string,
  tf: Timeframe,
  launchTime: number,
  latest: number,
): Promise<number | null> {
  const step = intervalMs(tf);
  const pageLimit = getSettings().klinePageLimit;
  const windowSpan = step * pageLimit;

  // Start a little before launch to tolerate any pre-launch candle rounding.
  let cursor = alignDown(Math.max(0, launchTime - step), tf);
  const maxWindows = 64; // safety bound (~64k candles of forward scan)

  for (let i = 0; i < maxWindows && cursor <= latest; i++) {
    const windowEnd = Math.min(cursor + windowSpan - step, latest);
    const page = await fetchKlinePage(client, {
      symbol,
      timeframe: tf,
      start: cursor,
      end: windowEnd,
      limit: pageLimit,
    });
    if (page.length > 0) return page[0]!.timestamp;
    cursor = windowEnd + step;
  }
  return null;
}

/** Determine [earliest, latest] available candles. Latest excludes the forming bar. */
export async function discoverRange(
  client: BybitClient,
  symbol: string,
  tf: Timeframe,
  launchTime: number,
  now: number = Date.now(),
): Promise<RangeDiscovery> {
  const latest = lastClosedOpen(now, tf);
  const earliest = await discoverEarliest(client, symbol, tf, launchTime, latest);
  return { earliestAvailable: earliest, latestAvailable: latest };
}
