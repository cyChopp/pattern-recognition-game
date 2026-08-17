import { parseArgs } from '../src/cli/args.js';
import { runDownload } from '../src/downloader/scheduler.js';
import { logger } from '../src/util/logger.js';

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  // Update = resume/append from the last stored candle forward. Safe to re-run.
  await runDownload('update', { symbol: args.symbol, timeframe: args.timeframe });
}

main().catch((err) => {
  logger.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exit(1);
});
