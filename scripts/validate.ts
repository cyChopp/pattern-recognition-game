import { parseArgs } from '../src/cli/args.js';
import { loadSymbolsConfig } from '../src/config/symbols.js';
import { loadDatasetMeta, saveDatasetMeta, getOrInitDatasetMeta } from '../src/storage/metadata.js';
import { readAllCandles } from '../src/storage/parquet.js';
import { existingPartitionYears } from '../src/storage/partitions.js';
import { validateSeries } from '../src/validation/candles.js';
import { detectGaps, totalMissing } from '../src/validation/gaps.js';
import { fmtUtc } from '../src/util/time.js';
import type { Timeframe } from '../src/core/types.js';

async function validateDataset(symbol: string, tf: Timeframe): Promise<boolean> {
  const years = existingPartitionYears(symbol, tf);
  if (years.length === 0) {
    process.stdout.write(`${symbol} ${tf}\n  · no data stored\n`);
    return true;
  }

  let candles;
  try {
    candles = await readAllCandles(symbol, tf); // throws if a partition is corrupt
  } catch (err) {
    process.stdout.write(`${symbol} ${tf}\n  ✗ corrupt Parquet: ${(err as Error).message}\n`);
    return false;
  }

  const vr = validateSeries(candles, tf);
  const gaps = detectGaps(candles, tf);
  const missing = totalMissing(gaps);

  process.stdout.write(`${symbol} ${tf}\n`);
  process.stdout.write(`  ${vr.issues.some((i) => i.reason.includes('order')) ? '✗' : '✓'} Chronological\n`);
  process.stdout.write(`  ${vr.duplicates === 0 ? '✓' : '✗'} No duplicates${vr.duplicates ? ` (${vr.duplicates})` : ''}\n`);
  const ohlcBad = vr.issues.filter((i) => !i.reason.includes('order') && !i.reason.includes('duplicate')).length;
  process.stdout.write(`  ${ohlcBad === 0 ? '✓' : '✗'} OHLC valid${ohlcBad ? ` (${ohlcBad} bad)` : ''}\n`);
  process.stdout.write(`  ✓ Parquet valid (${years.length} partition${years.length === 1 ? '' : 's'})\n`);
  if (missing > 0) {
    process.stdout.write(`  ⚠ ${missing} missing interval${missing === 1 ? '' : 's'} across ${gaps.length} gap${gaps.length === 1 ? '' : 's'}\n`);
    for (const g of gaps.slice(0, 5)) {
      process.stdout.write(`      ${fmtUtc(g.from)} → ${fmtUtc(g.to)} (${g.missing})\n`);
    }
    if (gaps.length > 5) process.stdout.write(`      … ${gaps.length - 5} more\n`);
  } else {
    process.stdout.write(`  ✓ No internal gaps\n`);
  }

  const passed = vr.ok || (ohlcBad === 0 && vr.duplicates === 0 && !vr.issues.some((i) => i.reason.includes('order')));
  const meta = loadDatasetMeta(symbol, tf) ?? getOrInitDatasetMeta(symbol, tf);
  meta.validationStatus = passed ? 'passed' : 'failed';
  saveDatasetMeta(meta);
  return passed;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadSymbolsConfig();
  const symbols = args.symbol ? [args.symbol] : cfg.symbols;
  const timeframes: Timeframe[] = args.timeframe ? [args.timeframe] : cfg.timeframes;

  let allOk = true;
  for (const symbol of symbols) {
    for (const tf of timeframes) {
      const ok = await validateDataset(symbol, tf);
      allOk = allOk && ok;
    }
  }
  process.stdout.write(`\n${allOk ? '✓ All validated datasets passed' : '✗ Some datasets have issues'}\n`);
  if (!allOk) process.exit(2);
}

main().catch((err) => {
  process.stderr.write((err instanceof Error ? err.stack ?? err.message : String(err)) + '\n');
  process.exit(1);
});
