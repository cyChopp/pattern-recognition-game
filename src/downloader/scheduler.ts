import { BybitClient } from '../bybit/client.js';
import { BybitMarketDataProvider } from '../provider/BybitMarketDataProvider.js';
import { fetchLinearInstruments, classifySymbol } from '../bybit/instruments.js';
import { checkContract } from '../validation/contracts.js';
import { downloadDataset, type DownloadOptions } from './historical.js';
import { ProgressReporter } from '../cli/progress.js';
import { loadSymbolsConfig } from '../config/symbols.js';
import { saveContracts } from '../storage/metadata.js';
import type { ContractInfo, Timeframe } from '../core/types.js';
import { logger } from '../util/logger.js';

export type RunFilter = {
  symbol?: string;
  timeframe?: Timeframe;
};

export type ValidatedSymbols = {
  contracts: ContractInfo[];
  downloadable: ContractInfo[];
};

/**
 * Fetch the live linear universe, classify every configured symbol against the
 * strict scope (linear + perpetual + USDT), persist contract metadata, and
 * return which symbols are safe to download. Unavailable symbols are reported
 * but never abort the run.
 */
export async function validateSymbols(
  client: BybitClient,
  filterSymbol?: string,
): Promise<ValidatedSymbols> {
  const cfg = loadSymbolsConfig();
  const symbols = filterSymbol ? cfg.symbols.filter((s) => s === filterSymbol) : cfg.symbols;
  if (filterSymbol && symbols.length === 0) {
    throw new Error(`symbol ${filterSymbol} is not present in config/symbols.json`);
  }

  logger.info(`Fetching Bybit linear instruments…`);
  const universe = await fetchLinearInstruments(client);

  const contracts: ContractInfo[] = [];
  const downloadable: ContractInfo[] = [];
  for (const symbol of symbols) {
    const info = classifySymbol(symbol, cfg.quoteCoin, universe);
    contracts.push(info);
    const check = checkContract(info, cfg.quoteCoin);
    if (check.downloadable) {
      downloadable.push(info);
      logger.info(`✓ ${symbol}  ${info.contractType}  launch ${new Date(info.launchTime).toISOString().slice(0, 10)}`);
    } else {
      logger.warn(`✗ ${symbol}  unavailable — ${check.reasons.join('; ')}`);
    }
  }

  saveContracts(contracts);
  return { contracts, downloadable };
}

/**
 * Run a full download or update across the configured symbols × timeframes in a
 * controlled, one-dataset-at-a-time order. A persistent IP-limit failure aborts
 * the whole run (state already checkpointed); any other per-dataset error is
 * logged and the run continues to the next dataset.
 */
export async function runDownload(mode: 'download' | 'update', filter: RunFilter = {}): Promise<void> {
  const cfg = loadSymbolsConfig();
  const client = new BybitClient();
  const provider = new BybitMarketDataProvider(client);

  const { downloadable } = await validateSymbols(client, filter.symbol);
  if (downloadable.length === 0) {
    logger.warn('No downloadable symbols. Nothing to do.');
    return;
  }

  const timeframes: Timeframe[] = filter.timeframe ? [filter.timeframe] : cfg.timeframes;
  const total = downloadable.length * timeframes.length;
  const reporter = new ProgressReporter(client.limiter, total);

  const options: DownloadOptions = { mode };
  let done = 0;

  for (const info of downloadable) {
    for (const tf of timeframes) {
      reporter.setDatasetsDone(done);
      logger.info(`\n▶ ${info.symbol} ${tf} (${mode})`);
      try {
        await downloadDataset({ client, provider, reporter }, info.symbol, tf, info, options);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/IP limit persisted/i.test(msg)) {
          logger.error(`Aborting run: ${msg}`);
          reporter.finishLine();
          throw err;
        }
        logger.error(`${info.symbol} ${tf} failed: ${msg} — continuing`);
      }
      done++;
      reporter.setDatasetsDone(done);
      reporter.finishLine();
    }
  }

  logger.info(`\nRun complete: ${done}/${total} datasets processed.`);
}
