import fs from 'node:fs';
import { parseArgs } from '../src/cli/args.js';
import { loadSymbolsConfig } from '../src/config/symbols.js';
import { loadDatasetMeta } from '../src/storage/metadata.js';
import { getStoredBounds } from '../src/data/query.js';
import { existingPartitionYears, partitionPath } from '../src/storage/partitions.js';
import { fmtUtc } from '../src/util/time.js';
import type { Timeframe } from '../src/core/types.js';

function datasetBytes(symbol: string, tf: Timeframe): number {
  let bytes = 0;
  for (const y of existingPartitionYears(symbol, tf)) {
    try {
      bytes += fs.statSync(partitionPath(symbol, tf, y)).size;
    } catch {
      /* ignore */
    }
  }
  return bytes;
}

function human(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)} ${units[i]}`;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadSymbolsConfig();
  const symbols = args.symbol ? [args.symbol] : cfg.symbols;
  const timeframes: Timeframe[] = args.timeframe ? [args.timeframe] : cfg.timeframes;

  let totalCandles = 0;
  let totalBytes = 0;

  for (const symbol of symbols) {
    process.stdout.write(`\n${symbol}\n`);
    for (const tf of timeframes) {
      const meta = loadDatasetMeta(symbol, tf);
      const bounds = await getStoredBounds(symbol, tf);
      const bytes = datasetBytes(symbol, tf);
      totalCandles += bounds.count;
      totalBytes += bytes;

      const avail = meta
        ? `${fmtUtc(meta.earliestAvailable)} → ${fmtUtc(meta.latestAvailable)}`
        : 'unknown';
      const stored =
        bounds.earliest != null ? `${fmtUtc(bounds.earliest)} → ${fmtUtc(bounds.latest)}` : '—';
      const status = meta?.status ?? 'pending';

      process.stdout.write(
        `  ${tf.padEnd(4)}  status=${status.padEnd(11)}  candles=${String(bounds.count).padStart(9)}  ` +
          `size=${human(bytes).padStart(9)}\n` +
          `        available: ${avail}\n` +
          `        stored:    ${stored}\n`,
      );
    }
  }

  process.stdout.write(
    `\nTOTAL  candles=${totalCandles.toLocaleString()}  size=${human(totalBytes)}\n`,
  );
}

main().catch((err) => {
  process.stderr.write((err instanceof Error ? err.stack ?? err.message : String(err)) + '\n');
  process.exit(1);
});
