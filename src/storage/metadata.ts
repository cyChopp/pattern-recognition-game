import fs from 'node:fs';
import type { ContractInfo, DatasetMetadata, Timeframe } from '../core/types.js';
import { datasetMetaPath, symbolsMetaPath, metadataDir, ensureDir } from './partitions.js';

/** Write JSON atomically (temp + rename) so a crash can't corrupt state. */
function writeJsonAtomic(file: string, data: unknown): void {
  ensureDir(metadataDir());
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export function loadDatasetMeta(symbol: string, tf: Timeframe): DatasetMetadata | null {
  const file = datasetMetaPath(symbol, tf);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as DatasetMetadata;
  } catch {
    return null;
  }
}

export function saveDatasetMeta(meta: DatasetMetadata): void {
  writeJsonAtomic(datasetMetaPath(meta.symbol, meta.timeframe), meta);
}

/** Create a fresh metadata record for a dataset that has never been touched. */
export function newDatasetMeta(symbol: string, tf: Timeframe): DatasetMetadata {
  return {
    symbol,
    timeframe: tf,
    earliestAvailable: null,
    latestAvailable: null,
    earliestDownloaded: null,
    latestDownloaded: null,
    lastSuccessfulRequest: null,
    candleCount: 0,
    status: 'pending',
    lastUpdated: null,
    validationStatus: 'unknown',
    error: null,
  };
}

export function getOrInitDatasetMeta(symbol: string, tf: Timeframe): DatasetMetadata {
  return loadDatasetMeta(symbol, tf) ?? newDatasetMeta(symbol, tf);
}

/** Persist the validated contract universe (data/metadata/symbols.json). */
export function saveContracts(contracts: ContractInfo[]): void {
  writeJsonAtomic(symbolsMetaPath(), {
    updatedAt: Date.now(),
    contracts,
  });
}

export function loadContracts(): ContractInfo[] {
  const file = symbolsMetaPath();
  if (!fs.existsSync(file)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(raw.contracts) ? (raw.contracts as ContractInfo[]) : [];
  } catch {
    return [];
  }
}
