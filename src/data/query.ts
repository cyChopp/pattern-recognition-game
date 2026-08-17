import fs from 'node:fs';
import path from 'node:path';
import type { Candle, Timeframe } from '../core/types.js';
import { TIMEFRAMES } from '../core/types.js';
import { partitionPath, existingPartitionYears, dataDir } from '../storage/partitions.js';
import { readPartitionFile } from '../storage/parquet.js';
import { loadDatasetMeta } from '../storage/metadata.js';
import { utcYear } from '../util/time.js';

export type GetCandlesParams = {
  symbol: string;
  timeframe: Timeframe;
  /** Inclusive lower bound (epoch ms). Omit for earliest stored. */
  start?: number;
  /** Inclusive upper bound (epoch ms). Omit for latest stored. */
  end?: number;
};

/**
 * Local, offline candle access for the pattern-recognition app.
 *
 * Reads ONLY the yearly partitions overlapping [start, end], so a narrow query
 * never loads the whole multi-year dataset. Returns candles oldest → newest.
 * The chart application should depend on this — never on the Bybit API.
 */
export async function getCandles(params: GetCandlesParams): Promise<Candle[]> {
  const { symbol, timeframe } = params;
  const start = params.start ?? -Infinity;
  const end = params.end ?? Infinity;

  const startYear = Number.isFinite(start) ? utcYear(start as number) : -Infinity;
  const endYear = Number.isFinite(end) ? utcYear(end as number) : Infinity;

  const years = existingPartitionYears(symbol, timeframe).filter(
    (y) => y >= startYear && y <= endYear,
  );

  const out: Candle[] = [];
  for (const year of years) {
    const candles = await readPartitionFile(partitionPath(symbol, timeframe, year));
    for (const c of candles) {
      if (c.timestamp >= start && c.timestamp <= end) out.push(c);
    }
  }
  out.sort((a, b) => a.timestamp - b.timestamp);
  return out;
}

export type DatasetSummary = {
  symbol: string;
  timeframe: Timeframe;
  earliest: number | null;
  latest: number | null;
  count: number;
};

/**
 * Enumerate every stored dataset by scanning the data directory. Uses cached
 * metadata for bounds/counts when available (cheap); no Parquet is read here.
 */
export function listDatasets(): DatasetSummary[] {
  const root = dataDir();
  if (!fs.existsSync(root)) return [];
  const out: DatasetSummary[] = [];

  for (const symbol of fs.readdirSync(root)) {
    if (symbol === 'metadata') continue;
    const symDir = path.join(root, symbol);
    if (!fs.statSync(symDir).isDirectory()) continue;

    for (const tf of TIMEFRAMES) {
      const years = existingPartitionYears(symbol, tf);
      if (years.length === 0) continue;
      const meta = loadDatasetMeta(symbol, tf);
      out.push({
        symbol,
        timeframe: tf,
        earliest: meta?.earliestDownloaded ?? null,
        latest: meta?.latestDownloaded ?? null,
        count: meta?.candleCount ?? 0,
      });
    }
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** List the [earliest, latest] stored candle timestamps for a dataset. */
export async function getStoredBounds(
  symbol: string,
  timeframe: Timeframe,
): Promise<{ earliest: number | null; latest: number | null; count: number }> {
  const years = existingPartitionYears(symbol, timeframe);
  if (years.length === 0) return { earliest: null, latest: null, count: 0 };

  let earliest: number | null = null;
  let latest: number | null = null;
  let count = 0;
  for (const year of years) {
    const candles = await readPartitionFile(partitionPath(symbol, timeframe, year));
    count += candles.length;
    if (candles.length > 0) {
      if (earliest == null) earliest = candles[0]!.timestamp;
      latest = candles[candles.length - 1]!.timestamp;
    }
  }
  return { earliest, latest, count };
}
