import { BybitClient } from '../bybit/client.js';
import type { MarketDataProvider } from '../provider/MarketDataProvider.js';
import type { Candle, ContractInfo, DatasetMetadata, Timeframe } from '../core/types.js';
import { intervalMs } from '../core/timeframe.js';
import { discoverRange, type RangeDiscovery } from './discovery.js';
import { mergeCandles } from '../storage/parquet.js';
import { getOrInitDatasetMeta, saveDatasetMeta } from '../storage/metadata.js';
import { sortAndDedupe, validateCandle } from '../validation/candles.js';
import { logger } from '../util/logger.js';
import type { ProgressReporter } from '../cli/progress.js';

/** Flush buffered candles to Parquet at least this often (bounds memory + checkpoints resume). */
const FLUSH_EVERY = Number(process.env.FLUSH_EVERY) || 20_000;

export type DownloadDeps = {
  client: BybitClient;
  provider: MarketDataProvider;
  reporter?: ProgressReporter;
  /** Override range discovery (tests inject a fixed range to avoid network). */
  discover?: (symbol: string, tf: Timeframe, launchTime: number) => Promise<RangeDiscovery>;
};

export type DownloadOptions = {
  /** 'download' walks full history; 'update' only appends after the last stored candle. */
  mode: 'download' | 'update';
  /** Re-scan from earliest even if data already exists (dedupe makes it safe). */
  force?: boolean;
};

/**
 * Download (or update) one symbol+timeframe dataset.
 *
 * Fully resumable: on entry it resumes from `latestDownloaded + interval`, so an
 * interrupted run never restarts from scratch. Candles are streamed page by
 * page, validated, buffered per flush window, written to yearly Parquet
 * partitions, and metadata is checkpointed after every flush.
 */
export async function downloadDataset(
  deps: DownloadDeps,
  symbol: string,
  tf: Timeframe,
  info: ContractInfo,
  options: DownloadOptions,
): Promise<DatasetMetadata> {
  const { client, provider, reporter } = deps;
  const step = intervalMs(tf);
  const meta = getOrInitDatasetMeta(symbol, tf);
  meta.error = null;

  // 1. Refresh available range (earliest is cached once discovered).
  meta.status = 'discovering';
  saveDatasetMeta(meta);
  try {
    const range = deps.discover
      ? await deps.discover(symbol, tf, info.launchTime)
      : await discoverRange(client, symbol, tf, info.launchTime);
    if (range.earliestAvailable != null) meta.earliestAvailable = range.earliestAvailable;
    meta.latestAvailable = range.latestAvailable;
    saveDatasetMeta(meta);

    if (meta.earliestAvailable == null) {
      meta.status = 'unavailable';
      meta.error = 'no candles available from Bybit';
      saveDatasetMeta(meta);
      logger.warn(`${symbol} ${tf}: no historical candles available`);
      return meta;
    }

    // 2. Determine the resume cursor.
    let cursor: number;
    if (options.force) {
      cursor = meta.earliestAvailable;
    } else if (meta.latestDownloaded != null) {
      cursor = meta.latestDownloaded + step;
    } else {
      cursor = meta.earliestAvailable;
    }

    const latest = meta.latestAvailable;
    if (cursor > latest) {
      meta.status = 'complete';
      meta.lastUpdated = Date.now();
      saveDatasetMeta(meta);
      return meta; // already current — running again does nothing (no duplicates)
    }

    // 3. Stream and persist.
    meta.status = 'downloading';
    saveDatasetMeta(meta);

    let buffer: Candle[] = [];
    let downloaded = 0;
    let requests = 0;
    let invalidDropped = 0;

    const flush = async (): Promise<void> => {
      if (buffer.length === 0) return;
      const { candles: clean } = sortAndDedupe(buffer);
      const { added } = await mergeCandles(symbol, tf, clean);
      const first = clean[0]!.timestamp;
      const last = clean[clean.length - 1]!.timestamp;
      meta.earliestDownloaded =
        meta.earliestDownloaded == null ? first : Math.min(meta.earliestDownloaded, first);
      meta.latestDownloaded =
        meta.latestDownloaded == null ? last : Math.max(meta.latestDownloaded, last);
      meta.candleCount += added;
      meta.lastSuccessfulRequest = Date.now();
      meta.lastUpdated = Date.now();
      saveDatasetMeta(meta);
      buffer = [];
    };

    for await (const page of provider.streamHistoricalCandles({
      symbol,
      timeframe: tf,
      startTime: cursor,
      endTime: latest,
    })) {
      requests++;
      for (const c of page.candles) {
        if (validateCandle(c, tf) === null) {
          buffer.push(c);
          downloaded++;
        } else {
          invalidDropped++;
        }
      }
      meta.lastSuccessfulRequest = Date.now();

      if (buffer.length >= FLUSH_EVERY) await flush();

      reporter?.render({
        symbol,
        timeframe: tf,
        rangeStart: meta.earliestAvailable,
        rangeEnd: latest,
        cursor: page.windowEnd,
        candlesDownloaded: (meta.candleCount ?? 0) + buffer.length,
        requests,
      });
    }

    await flush();

    if (invalidDropped > 0) logger.warn(`${symbol} ${tf}: dropped ${invalidDropped} invalid candles`);

    meta.status = 'complete';
    meta.lastUpdated = Date.now();
    saveDatasetMeta(meta);
    reporter?.render(
      {
        symbol,
        timeframe: tf,
        rangeStart: meta.earliestAvailable,
        rangeEnd: latest,
        cursor: latest,
        candlesDownloaded: meta.candleCount,
        requests,
      },
      true,
    );
    return meta;
  } catch (err) {
    meta.status = 'error';
    meta.error = err instanceof Error ? err.message : String(err);
    saveDatasetMeta(meta);
    throw err;
  }
}
