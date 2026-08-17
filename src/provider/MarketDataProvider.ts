import type { Candle, Timeframe } from '../core/types.js';

/**
 * Abstraction over a historical market-data source. Bybit is the only
 * implementation today, but the storage/download layers depend on this
 * interface — not on Bybit directly — so another provider can be added later.
 */
export interface MarketDataProvider {
  readonly name: string;

  /** Fetch candles for a bounded [startTime, endTime] range, oldest → newest. */
  getHistoricalCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    startTime: number;
    endTime: number;
  }): Promise<Candle[]>;

  /**
   * Stream a historical range as pages (memory-safe for multi-year ranges).
   * The downloader uses this rather than buffering the whole range.
   */
  streamHistoricalCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    startTime: number;
    endTime: number;
  }): AsyncGenerator<{ candles: Candle[]; windowStart: number; windowEnd: number }>;
}
