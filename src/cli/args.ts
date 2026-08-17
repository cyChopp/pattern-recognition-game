import { TIMEFRAMES, type Timeframe } from '../core/types.js';

export type CliArgs = {
  symbol?: string;
  timeframe?: Timeframe;
  force: boolean;
};

/** Parse `--symbol BTCUSDT --timeframe 5m --force` style args (order-free). */
export function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--symbol' || a === '-s') {
      out.symbol = argv[++i]?.toUpperCase();
    } else if (a === '--timeframe' || a === '-t') {
      const tf = argv[++i];
      if (tf && (TIMEFRAMES as string[]).includes(tf)) out.timeframe = tf as Timeframe;
      else throw new Error(`invalid --timeframe "${tf}". Valid: ${TIMEFRAMES.join(', ')}`);
    } else if (a === '--force') {
      out.force = true;
    }
  }
  return out;
}
