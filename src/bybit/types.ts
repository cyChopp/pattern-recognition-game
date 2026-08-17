/** Envelope returned by every Bybit V5 endpoint. */
export type BybitEnvelope<T> = {
  retCode: number;
  retMsg: string;
  result: T;
  time: number;
};

export type BybitKlineResult = {
  category: string;
  symbol: string;
  /** Each row: [start, open, high, low, close, volume, turnover] as strings. */
  list: string[][];
};

export type BybitInstrument = {
  symbol: string;
  contractType: string; // "LinearPerpetual" | "LinearFutures" | "InversePerpetual" | ...
  status: string; // "Trading" | "PreLaunch" | ...
  baseCoin: string;
  quoteCoin: string;
  settleCoin: string;
  launchTime: string; // epoch ms as string
};

export type BybitInstrumentsResult = {
  category: string;
  list: BybitInstrument[];
  nextPageCursor?: string;
};

/** Rate-limit headers Bybit returns on market endpoints. */
export type RateLimitHeaders = {
  limit: number | null;
  status: number | null; // remaining
  resetTimestamp: number | null;
};
