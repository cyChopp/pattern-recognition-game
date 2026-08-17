import fs from 'node:fs';
import path from 'node:path';
import type { Timeframe } from '../core/types.js';
import { getSettings } from '../config/settings.js';

/** Root data directory (absolute). */
export function dataDir(): string {
  return getSettings().dataDir;
}

export function metadataDir(): string {
  return path.join(dataDir(), 'metadata');
}

/** Directory holding a symbol+timeframe's yearly Parquet partitions. */
export function datasetDir(symbol: string, tf: Timeframe): string {
  return path.join(dataDir(), symbol, tf);
}

/** Absolute path to one yearly Parquet partition. */
export function partitionPath(symbol: string, tf: Timeframe, year: number): string {
  return path.join(datasetDir(symbol, tf), `${year}.parquet`);
}

/** Metadata JSON file for a single symbol+timeframe dataset. */
export function datasetMetaPath(symbol: string, tf: Timeframe): string {
  return path.join(metadataDir(), `${symbol}_${tf}.json`);
}

/** Contract-metadata file (all validated symbols). */
export function symbolsMetaPath(): string {
  return path.join(metadataDir(), 'symbols.json');
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/** List the years that already have a partition file for a dataset. */
export function existingPartitionYears(symbol: string, tf: Timeframe): number[] {
  const dir = datasetDir(symbol, tf);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{4}\.parquet$/.test(f))
    .map((f) => Number(f.slice(0, 4)))
    .sort((a, b) => a - b);
}
