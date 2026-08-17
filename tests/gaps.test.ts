import { describe, it, expect } from 'vitest';
import { detectGaps, totalMissing } from '../src/validation/gaps.js';
import type { Candle } from '../src/core/types.js';

const step = 5 * 60_000;
const base = 1700000000000 - (1700000000000 % step);

function at(i: number): Candle {
  return { timestamp: base + i * step, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 };
}

describe('detectGaps', () => {
  it('reports a single missing interval', () => {
    // 0,1,3 → 2 is missing
    const gaps = detectGaps([at(0), at(1), at(3)], '5m');
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.from).toBe(base + 2 * step);
    expect(gaps[0]!.to).toBe(base + 2 * step);
    expect(gaps[0]!.missing).toBe(1);
  });

  it('reports a multi-candle gap and totals correctly', () => {
    const gaps = detectGaps([at(0), at(5)], '5m'); // 1,2,3,4 missing
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.missing).toBe(4);
    expect(totalMissing(gaps)).toBe(4);
  });

  it('finds no gaps in a contiguous series', () => {
    expect(detectGaps([at(0), at(1), at(2), at(3)], '5m')).toHaveLength(0);
  });
});
