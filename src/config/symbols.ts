import fs from 'node:fs';
import path from 'node:path';
import { TIMEFRAMES, type Timeframe } from '../core/types.js';

export type SymbolsConfig = {
  category: 'linear';
  quoteCoin: string;
  timeframes: Timeframe[];
  symbols: string[];
};

/** Read and lightly validate config/symbols.json. */
export function loadSymbolsConfig(): SymbolsConfig {
  const file = path.resolve(process.cwd(), 'config/symbols.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));

  if (raw.category !== 'linear') {
    throw new Error(`config/symbols.json: category must be "linear", got "${raw.category}"`);
  }
  if (!Array.isArray(raw.symbols) || raw.symbols.length === 0) {
    throw new Error('config/symbols.json: "symbols" must be a non-empty array');
  }

  const timeframes: Timeframe[] = Array.isArray(raw.timeframes)
    ? raw.timeframes.filter((t: string): t is Timeframe => (TIMEFRAMES as string[]).includes(t))
    : [...TIMEFRAMES];

  if (timeframes.length === 0) {
    throw new Error('config/symbols.json: no valid timeframes configured');
  }

  return {
    category: 'linear',
    quoteCoin: typeof raw.quoteCoin === 'string' ? raw.quoteCoin : 'USDT',
    timeframes,
    symbols: [...new Set<string>(raw.symbols)],
  };
}
