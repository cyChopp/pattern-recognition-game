import { describe, it, expect } from 'vitest';
import { normalizeKlines } from '../src/bybit/klines.js';

describe('normalizeKlines', () => {
  it('reverses Bybit newest-first rows into oldest → newest candles', () => {
    // Bybit returns newest first.
    const raw = [
      ['1700000600000', '3', '4', '2', '3.5', '10', '0'],
      ['1700000300000', '2', '3', '1', '2.5', '20', '0'],
      ['1700000000000', '1', '2', '0.5', '1.5', '30', '0'],
    ];
    const candles = normalizeKlines(raw);
    expect(candles.map((c) => c.timestamp)).toEqual([1700000000000, 1700000300000, 1700000600000]);
    expect(candles[0]).toEqual({
      timestamp: 1700000000000,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      volume: 30,
    });
  });

  it('parses numeric fields and skips malformed rows', () => {
    const candles = normalizeKlines([['1700000000000', '1', '2', '0.5', '1.5', '30']]);
    expect(candles).toHaveLength(1);
    expect(typeof candles[0]!.open).toBe('number');
    expect(normalizeKlines([['bad']])).toHaveLength(0);
  });
});
