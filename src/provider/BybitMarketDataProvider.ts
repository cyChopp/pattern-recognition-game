import { BybitClient } from '../bybit/client.js';
import { iterateWindows } from '../downloader/pagination.js';
import type { MarketDataProvider } from './MarketDataProvider.js';
import type { Candle, Timeframe } from '../core/types.js';
import { sortAndDedupe } from '../validation/candles.js';
import { getSettings } from '../config/settings.js';

/** Bybit V5 linear-perpetual implementation of {@link MarketDataProvider}. */
export class BybitMarketDataProvider implements MarketDataProvider {
  readonly name = 'bybit';
  private readonly client: BybitClient;
  private readonly pageLimit: number;

  constructor(client: BybitClient = new BybitClient()) {
    this.client = client;
    this.pageLimit = getSettings().klinePageLimit;
  }

  async *streamHistoricalCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    startTime: number;
    endTime: number;
  }): AsyncGenerator<{ candles: Candle[]; windowStart: number; windowEnd: number }> {
    yield* iterateWindows(this.client, {
      symbol: params.symbol,
      timeframe: params.timeframe,
      start: params.startTime,
      end: params.endTime,
      pageLimit: this.pageLimit,
    });
  }

  /** Convenience for bounded ranges — buffers the whole result in memory. */
  async getHistoricalCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    startTime: number;
    endTime: number;
  }): Promise<Candle[]> {
    const all: Candle[] = [];
    for await (const page of this.streamHistoricalCandles(params)) {
      all.push(...page.candles);
    }
    return sortAndDedupe(all).candles;
  }
}
