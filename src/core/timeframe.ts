import type { Timeframe } from './types.js';

/** Bybit V5 kline `interval` code for each timeframe. */
const BYBIT_INTERVAL: Record<Timeframe, string> = {
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

/** Duration of one candle in milliseconds for each timeframe. */
const INTERVAL_MS: Record<Timeframe, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

export function toBybitInterval(tf: Timeframe): string {
  return BYBIT_INTERVAL[tf];
}

export function intervalMs(tf: Timeframe): number {
  return INTERVAL_MS[tf];
}

/** Align a timestamp DOWN to the candle-open boundary for the timeframe (UTC). */
export function alignDown(ts: number, tf: Timeframe): number {
  const ms = INTERVAL_MS[tf];
  return Math.floor(ts / ms) * ms;
}

/**
 * Open time of the most recent CLOSED candle at `now`.
 * The currently-forming candle is excluded so we never persist a partial bar.
 */
export function lastClosedOpen(now: number, tf: Timeframe): number {
  return alignDown(now, tf) - INTERVAL_MS[tf];
}

/** True when `ts` sits exactly on a candle-open boundary for the timeframe. */
export function isAligned(ts: number, tf: Timeframe): boolean {
  return ts % INTERVAL_MS[tf] === 0;
}
