import type { Candle, Timeframe } from '../core/types.js';
import { isAligned } from '../core/timeframe.js';

export type CandleIssue = {
  timestamp: number;
  reason: string;
};

export type ValidationResult = {
  ok: boolean;
  issues: CandleIssue[];
  count: number;
  duplicates: number;
};

/**
 * Sort candles oldest → newest and drop duplicate timestamps, keeping the LAST
 * occurrence for each timestamp (later pages/updates supersede earlier ones).
 * Pure: returns a new array.
 */
export function sortAndDedupe(candles: Candle[]): { candles: Candle[]; duplicatesRemoved: number } {
  if (candles.length === 0) return { candles: [], duplicatesRemoved: 0 };
  const byTs = new Map<number, Candle>();
  for (const c of candles) byTs.set(c.timestamp, c);
  const out = [...byTs.values()].sort((a, b) => a.timestamp - b.timestamp);
  return { candles: out, duplicatesRemoved: candles.length - out.length };
}

function isFiniteNum(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Validate a single candle's OHLCV invariants. Returns a reason or null. */
export function validateCandle(c: Candle, tf: Timeframe): string | null {
  if (!isFiniteNum(c.timestamp) || c.timestamp <= 0) return 'invalid timestamp';
  if (!isAligned(c.timestamp, tf)) return 'timestamp not aligned to timeframe';
  for (const [k, v] of [
    ['open', c.open],
    ['high', c.high],
    ['low', c.low],
    ['close', c.close],
    ['volume', c.volume],
  ] as const) {
    if (!isFiniteNum(v)) return `non-finite ${k}`;
  }
  if (c.volume < 0) return 'negative volume';
  if (c.high < c.low) return 'high < low';
  if (c.high < c.open) return 'high < open';
  if (c.high < c.close) return 'high < close';
  if (c.low > c.open) return 'low > open';
  if (c.low > c.close) return 'low > close';
  return null;
}

/**
 * Validate a chronological candle series: ordering, duplicate timestamps, and
 * per-candle OHLC invariants. Assumes/expects the series is already sorted.
 */
export function validateSeries(candles: Candle[], tf: Timeframe): ValidationResult {
  const issues: CandleIssue[] = [];
  let duplicates = 0;
  let prev = -Infinity;

  for (const c of candles) {
    if (c.timestamp < prev) {
      issues.push({ timestamp: c.timestamp, reason: 'out of chronological order' });
    } else if (c.timestamp === prev) {
      duplicates++;
      issues.push({ timestamp: c.timestamp, reason: 'duplicate timestamp' });
    }
    prev = c.timestamp;

    const reason = validateCandle(c, tf);
    if (reason) issues.push({ timestamp: c.timestamp, reason });
  }

  return { ok: issues.length === 0, issues, count: candles.length, duplicates };
}
