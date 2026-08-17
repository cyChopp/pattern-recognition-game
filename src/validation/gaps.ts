import type { Candle, Timeframe } from '../core/types.js';
import { intervalMs } from '../core/timeframe.js';

export type Gap = {
  /** First missing candle open time (inclusive). */
  from: number;
  /** Last missing candle open time (inclusive). */
  to: number;
  /** Number of missing candles in the gap. */
  missing: number;
};

/**
 * Detect missing intervals INSIDE a sorted, deduplicated candle series.
 *
 * This only reports gaps between the first and last stored candle — i.e. real
 * holes in an otherwise-continuous dataset. It does NOT invent candles before
 * the first bar (that is "contract didn't exist yet", handled by comparing the
 * first stored candle to the contract launch time elsewhere).
 *
 * Missing candles are never fabricated, forward-filled, or interpolated.
 */
export function detectGaps(candles: Candle[], tf: Timeframe): Gap[] {
  const step = intervalMs(tf);
  const gaps: Gap[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1]!.timestamp;
    const cur = candles[i]!.timestamp;
    const expected = prev + step;
    if (cur > expected) {
      const from = expected;
      const to = cur - step;
      const missing = Math.round((to - from) / step) + 1;
      gaps.push({ from, to, missing });
    }
  }
  return gaps;
}

/** Total count of missing candles across all gaps. */
export function totalMissing(gaps: Gap[]): number {
  return gaps.reduce((sum, g) => sum + g.missing, 0);
}
