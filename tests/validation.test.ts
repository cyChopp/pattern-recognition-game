import { describe, it, expect } from 'vitest';
import { validateCandle, validateSeries, sortAndDedupe } from '../src/validation/candles.js';
import type { Candle } from '../src/core/types.js';

const step = 5 * 60_000;
const base = 1700000000000 - (1700000000000 % step); // aligned to 5m

function candle(i: number, over: Partial<Candle> = {}): Candle {
  return { timestamp: base + i * step, open: 10, high: 12, low: 9, close: 11, volume: 5, ...over };
}

describe('validateCandle', () => {
  it('accepts a well-formed candle', () => {
    expect(validateCandle(candle(0), '5m')).toBeNull();
  });

  it('rejects OHLC invariant violations', () => {
    expect(validateCandle(candle(0, { high: 8 }), '5m')).toMatch(/high/); // high < low/open/close
    expect(validateCandle(candle(0, { low: 13 }), '5m')).toMatch(/low|high/);
    expect(validateCandle(candle(0, { volume: -1 }), '5m')).toMatch(/volume/);
    expect(validateCandle(candle(0, { close: NaN }), '5m')).toMatch(/close/);
  });

  it('rejects timestamps not aligned to the timeframe', () => {
    expect(validateCandle(candle(0, { timestamp: base + 1234 }), '5m')).toMatch(/aligned/);
  });
});

describe('validateSeries', () => {
  it('flags out-of-order and duplicate timestamps', () => {
    const series = [candle(0), candle(0), candle(2)];
    const r = validateSeries(series, '5m');
    expect(r.duplicates).toBe(1);
    expect(r.ok).toBe(false);
  });

  it('passes a clean chronological series', () => {
    const series = [candle(0), candle(1), candle(2)];
    expect(validateSeries(series, '5m').ok).toBe(true);
  });
});

describe('sortAndDedupe', () => {
  it('sorts ascending and removes duplicate timestamps keeping the last', () => {
    const a = candle(1, { close: 1 });
    const b = candle(0);
    const c = candle(1, { close: 999 });
    const { candles, duplicatesRemoved } = sortAndDedupe([a, b, c]);
    expect(candles.map((x) => x.timestamp)).toEqual([base, base + step]);
    expect(duplicatesRemoved).toBe(1);
    expect(candles[1]!.close).toBe(999); // last one wins
  });
});
