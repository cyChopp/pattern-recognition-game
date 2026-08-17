# Bybit Perpetual Historical Market Data Downloader

Standalone, offline ingestion of **Bybit Linear USDT-settled Perpetual** OHLCV
candles into a local Parquet dataset, for later consumption by a separate
chart-based pattern-recognition app.

Scope is strict: `category=linear`, perpetual, USDT-quoted **only**. No spot,
options, dated/delivery futures, inverse contracts, or leveraged tokens. No API
credentials — public market endpoints only. No trading, no indicators.

Priorities, in order: **correctness → historical depth → reliability →
resumability → API safety → efficient storage.** Not speed. A multi-hour run is
fine; a rate-limit violation is not.

## Requirements

- Node.js ≥ 20
- `npm install`
- Copy `.env.example` → `.env` (optional; defaults are safe)

## Commands

```bash
npm run data:download     # full historical download (all 25 symbols × 5 timeframes)
npm run data:update       # append only new candles since the last stored bar
npm run data:validate     # integrity scan of the local dataset
npm run data:status       # per-dataset coverage, counts, size
npm test                  # unit + integration tests
```

Scope any command to one symbol / timeframe (useful for testing):

```bash
npm run data:download -- --symbol BTCUSDT
npm run data:download -- --symbol BTCUSDT --timeframe 5m
npm run data:update   -- --symbol ETHUSDT
```

`--force` re-scans from the earliest candle (dedupe makes it safe; it never
duplicates rows).

## What it does

1. Fetches Bybit's live linear instrument universe and **validates** each
   configured symbol (linear? perpetual? USDT quote+settle? tradable?). Out-of-
   scope or missing symbols are marked unavailable and skipped — never crash.
2. **Discovers** the earliest available candle per `symbol + timeframe` from the
   contract launch time (no blind scanning from 1970, no hardcoded start date).
3. **Downloads** each of the five timeframes directly from Bybit (`5m`, `15m`,
   `1h`, `4h`, `1d`) — larger timeframes are never derived from smaller ones.
4. **Normalizes** Bybit's newest-first rows to oldest→newest, sorts, and
   de-duplicates.
5. **Validates** OHLC invariants and detects internal gaps (missing candles are
   recorded, never fabricated / forward-filled / interpolated).
6. **Stores** as Parquet partitioned by `symbol / timeframe / year`, writing
   atomically (temp + rename).
7. **Checkpoints** metadata after every flush so an interrupted run resumes from
   the last persisted candle — never restarting the whole dataset.

## Rate-limit safety

- One **global** leaky-bucket limiter shared by all workers. Default **2 req/s**,
  concurrency **1** (max 2). Hard-clamped in config so it can't be pushed unsafe.
- **Adaptive throttling** from `X-Bapi-Limit` / `X-Bapi-Limit-Status` headers —
  slows down as the endpoint quota drops.
- **403 "access too frequent"** → stop, pause all workers, persist state, enter a
  ≥10-minute cooldown, then resume cautiously.
- **429 / retCode 10006** → escalating backoff 5s → 15s → 30s → 60s → 120s.
- Transient/5xx/network → exponential backoff with jitter. Every retry re-enters
  the global limiter. No IP rotation, ever.

## Layout

```
config/symbols.json      configured symbols, timeframes, scope
.env                     rate-limit + runtime settings (see .env.example)

src/
  bybit/                 client, rate limiter, instruments, klines
  provider/              MarketDataProvider abstraction + Bybit implementation
  downloader/            discovery, pagination, retry, historical, scheduler
  storage/               parquet, metadata, partitions
  validation/            candles (OHLC), gaps, contracts
  data/query.ts          local, offline candle access for the chart app
  core/, util/, cli/     types, timeframe math, errors, progress

scripts/                 download / update / validate / status entrypoints
tests/                   normalization, pagination, rate limiter, retry,
                         validation, gaps, dedup, resume, parquet
data/                    output: <symbol>/<tf>/<year>.parquet + metadata/
```

## Consuming the data (future app)

The chart app depends only on the local dataset — never on Bybit:

```ts
import { getCandles } from './src/data/query.js';

const candles = await getCandles({
  symbol: 'BTCUSDT',
  timeframe: '4h',
  start: Date.UTC(2023, 0, 1),
  end: Date.UTC(2024, 0, 1),
});
// → Candle[] { timestamp, open, high, low, close, volume }, oldest → newest
```

Only the year partitions overlapping the requested range are read.

## Candle schema

```ts
type Candle = {
  timestamp: number; // candle OPEN time, UTC epoch ms
  open: number; high: number; low: number; close: number; volume: number;
};
```

Timestamps are stored in UTC with no timezone conversion.
