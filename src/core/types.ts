/** A single OHLCV candle. Timestamp is the candle OPEN time in UTC epoch milliseconds. */
export type Candle = {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** Human-facing timeframe labels used across config, storage paths and the CLI. */
export type Timeframe = '5m' | '15m' | '1h' | '4h' | '1d';

export const TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];

/** Contract metadata captured from Bybit's instruments-info endpoint. */
export type ContractInfo = {
  symbol: string;
  exists: boolean;
  tradable: boolean;
  isLinear: boolean;
  isPerpetual: boolean;
  baseCoin: string;
  quoteCoin: string;
  settleCoin: string;
  contractType: string;
  status: string;
  launchTime: number;
};

/** Per (symbol + timeframe) persisted state that drives resumability. */
export type DatasetMetadata = {
  symbol: string;
  timeframe: Timeframe;
  earliestAvailable: number | null;
  latestAvailable: number | null;
  earliestDownloaded: number | null;
  latestDownloaded: number | null;
  lastSuccessfulRequest: number | null;
  candleCount: number;
  status: DatasetStatus;
  lastUpdated: number | null;
  validationStatus: 'unknown' | 'passed' | 'failed';
  error: string | null;
};

export type DatasetStatus =
  | 'pending'
  | 'discovering'
  | 'downloading'
  | 'complete'
  | 'unavailable'
  | 'error';
