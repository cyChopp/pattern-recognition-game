import fs from 'node:fs';
import path from 'node:path';
import { ParquetSchema, ParquetReader, ParquetWriter } from '@dsnp/parquetjs';
import type { Candle, Timeframe } from '../core/types.js';
import { partitionPath, datasetDir, ensureDir, existingPartitionYears } from './partitions.js';
import { sortAndDedupe } from '../validation/candles.js';
import { utcYear } from '../util/time.js';

/**
 * Parquet schema for one OHLCV candle.
 * timestamp is stored as INT64 (UTC epoch ms); prices/volume as DOUBLE.
 * SNAPPY compression keeps the large 5-minute partitions compact.
 */
const candleSchema = new ParquetSchema({
  timestamp: { type: 'INT64', compression: 'SNAPPY' },
  open: { type: 'DOUBLE', compression: 'SNAPPY' },
  high: { type: 'DOUBLE', compression: 'SNAPPY' },
  low: { type: 'DOUBLE', compression: 'SNAPPY' },
  close: { type: 'DOUBLE', compression: 'SNAPPY' },
  volume: { type: 'DOUBLE', compression: 'SNAPPY' },
});

/** Read every candle from a single Parquet file (sorted ascending on write). */
export async function readPartitionFile(filePath: string): Promise<Candle[]> {
  if (!fs.existsSync(filePath)) return [];
  const reader = await ParquetReader.openFile(filePath);
  try {
    const cursor = reader.getCursor();
    const out: Candle[] = [];
    let rec: Record<string, unknown> | null;
    while ((rec = (await cursor.next()) as Record<string, unknown> | null) && Object.keys(rec).length) {
      out.push({
        timestamp: Number(rec.timestamp),
        open: Number(rec.open),
        high: Number(rec.high),
        low: Number(rec.low),
        close: Number(rec.close),
        volume: Number(rec.volume),
      });
    }
    return out;
  } finally {
    await reader.close();
  }
}

/** Write candles to a Parquet file atomically (temp file + rename). */
export async function writePartitionFile(filePath: string, candles: Candle[]): Promise<void> {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  const writer = await ParquetWriter.openFile(candleSchema, tmp);
  try {
    for (const c of candles) {
      await writer.appendRow({
        timestamp: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    }
  } finally {
    await writer.close();
  }
  fs.renameSync(tmp, filePath);
}

/**
 * Merge new candles into the correct yearly partitions.
 *
 * Candles are grouped by UTC year; each affected year's existing partition is
 * read, merged with the new candles, de-duplicated and sorted, then rewritten
 * atomically. Only the years being touched are held in memory at once.
 *
 * Returns the years written and how many genuinely-new candles were added
 * (existing timestamps that were already stored do not count).
 */
export async function mergeCandles(
  symbol: string,
  tf: Timeframe,
  candles: Candle[],
): Promise<{ years: number[]; added: number }> {
  if (candles.length === 0) return { years: [], added: 0 };
  ensureDir(datasetDir(symbol, tf));

  const byYear = new Map<number, Candle[]>();
  for (const c of candles) {
    const y = utcYear(c.timestamp);
    let arr = byYear.get(y);
    if (!arr) byYear.set(y, (arr = []));
    arr.push(c);
  }

  const writtenYears: number[] = [];
  let added = 0;
  for (const [year, yearCandles] of [...byYear.entries()].sort((a, b) => a[0] - b[0])) {
    const file = partitionPath(symbol, tf, year);
    const existing = await readPartitionFile(file);
    const { candles: merged } = sortAndDedupe([...existing, ...yearCandles]);
    added += merged.length - existing.length;
    await writePartitionFile(file, merged);
    writtenYears.push(year);
  }
  return { years: writtenYears, added };
}

/** Count stored candles across every yearly partition of a dataset. */
export async function countStoredCandles(symbol: string, tf: Timeframe): Promise<number> {
  let total = 0;
  for (const year of existingPartitionYears(symbol, tf)) {
    total += (await readPartitionFile(partitionPath(symbol, tf, year))).length;
  }
  return total;
}

/** Read every stored candle for a dataset, oldest → newest (memory-heavy). */
export async function readAllCandles(symbol: string, tf: Timeframe): Promise<Candle[]> {
  const out: Candle[] = [];
  for (const year of existingPartitionYears(symbol, tf)) {
    out.push(...(await readPartitionFile(partitionPath(symbol, tf, year))));
  }
  return out;
}
