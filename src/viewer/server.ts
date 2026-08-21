import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCandles, getStoredBounds, listDatasets } from '../data/query.js';
import { intervalMs, alignDown } from '../core/timeframe.js';
import { existingPartitionYears } from '../storage/partitions.js';
import { TIMEFRAMES, type Candle, type Timeframe } from '../core/types.js';
import { loadStats, recordResult, recordPush, resetStats, listDailyStats } from './gameStats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.VIEWER_PORT) || 5173;

/** Path to the vendored Lightweight Charts standalone UMD bundle (offline). */
const LWC_PATH = path.join(
  process.cwd(),
  'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js',
);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const DAY = 86_400_000;
const HORIZON_MS: Record<string, number> = {
  '1w': 7 * DAY,
  '1m': 30 * DAY,
  '3m': 90 * DAY,
};

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function sendFile(res: http.ServerResponse, file: string): void {
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      // No caching — the dataset viewer is edited live; always serve fresh files.
      'Cache-Control': 'no-store, must-revalidate',
    });
    res.end(data);
  });
}

function isTimeframe(v: string | null): v is Timeframe {
  return v != null && (TIMEFRAMES as string[]).includes(v);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
  });
}

/** Split candles into Lightweight-Charts OHLC + colored volume series (UNIX seconds). */
function toChartRows(candles: Candle[]) {
  const ohlc = candles.map((c) => ({
    time: Math.floor(c.timestamp / 1000),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  }));
  const volume = candles.map((c) => ({
    time: Math.floor(c.timestamp / 1000),
    value: c.volume,
    color: c.close >= c.open ? 'rgba(38,166,154,0.5)' : 'rgba(239,83,80,0.5)',
  }));
  return { ohlc, volume };
}

/** Overall stored [earliest, latest] for a symbol across all its timeframes. */
async function symbolBounds(symbol: string): Promise<{ earliest: number; latest: number } | null> {
  const rows = listDatasets().filter((d) => d.symbol === symbol);
  let earliest = Infinity;
  let latest = -Infinity;
  for (const r of rows) {
    if (r.earliest != null) earliest = Math.min(earliest, r.earliest);
    if (r.latest != null) latest = Math.max(latest, r.latest);
  }
  if (!Number.isFinite(earliest) || !Number.isFinite(latest)) return null;
  return { earliest, latest };
}

// ── Browse API ───────────────────────────────────────────────────────────────

async function handleCandles(url: URL, res: http.ServerResponse): Promise<void> {
  const symbol = url.searchParams.get('symbol');
  const timeframe = url.searchParams.get('timeframe');
  if (!symbol || !isTimeframe(timeframe)) {
    sendJson(res, 400, { error: 'symbol and valid timeframe are required' });
    return;
  }
  const limitRaw = url.searchParams.get('limit');
  const all = limitRaw === 'all' || limitRaw === '0';
  const limit = Math.min(Math.max(Number(limitRaw) || 3000, 1), 200_000);
  let start = url.searchParams.get('start') ? Number(url.searchParams.get('start')) : undefined;
  let end = url.searchParams.get('end') ? Number(url.searchParams.get('end')) : undefined;

  if (start === undefined && end === undefined) {
    const bounds = await getStoredBounds(symbol, timeframe);
    if (bounds.latest == null) {
      sendJson(res, 200, { symbol, timeframe, candles: [], volume: [] });
      return;
    }
    end = bounds.latest;
    // 'All' → from the earliest stored candle; otherwise the last `limit` bars.
    start = all
      ? (bounds.earliest ?? 0)
      : Math.max(bounds.earliest ?? 0, end - (limit - 1) * intervalMs(timeframe));
  }

  const candles = await getCandles({ symbol, timeframe, start, end });
  const { ohlc, volume } = toChartRows(candles);
  sendJson(res, 200, { symbol, timeframe, candles: ohlc, volume });
}

// ── Game API ─────────────────────────────────────────────────────────────────

/** Pick a random anchor for a symbol that leaves history behind and `horizon` ahead. */
async function handleGameNext(url: URL, res: http.ServerResponse): Promise<void> {
  const symbol = url.searchParams.get('symbol');
  const horizon = url.searchParams.get('horizon') ?? '1m';
  if (!symbol) return sendJson(res, 400, { error: 'symbol required' });
  const horizonMs = HORIZON_MS[horizon];
  if (!horizonMs) return sendJson(res, 400, { error: 'invalid horizon' });

  const bounds = await symbolBounds(symbol);
  if (!bounds) return sendJson(res, 404, { error: 'no data for symbol' });

  const pad = 60 * DAY; // guarantee some visible history, even on the 1d chart
  const lo = bounds.earliest + pad;
  const hi = bounds.latest - horizonMs;
  if (hi <= lo) {
    return sendJson(res, 409, { error: 'not enough history for this horizon; try a shorter one' });
  }
  const anchor = Math.floor(lo + Math.random() * (hi - lo));
  sendJson(res, 200, { symbol, anchor, horizon, horizonMs });
}

/**
 * Full history up to (and including) the anchor — the entire past market is
 * returned so it can be scrolled/analyzed; the future stays hidden. An optional
 * `lookback` caps how many candles are returned (0/absent = everything).
 */
async function handleGameHistory(url: URL, res: http.ServerResponse): Promise<void> {
  const symbol = url.searchParams.get('symbol');
  const timeframe = url.searchParams.get('timeframe');
  const anchorRaw = Number(url.searchParams.get('anchor'));
  const lookbackRaw = Number(url.searchParams.get('lookback'));
  const lookback = Number.isFinite(lookbackRaw) && lookbackRaw > 0 ? lookbackRaw : 0;
  if (!symbol || !isTimeframe(timeframe) || !Number.isFinite(anchorRaw)) {
    return sendJson(res, 400, { error: 'symbol, valid timeframe and anchor required' });
  }
  const step = intervalMs(timeframe);
  const anchor = alignDown(anchorRaw, timeframe);
  const start = lookback > 0 ? anchor - (lookback - 1) * step : undefined; // undefined = from earliest
  const candles = await getCandles({ symbol, timeframe, start, end: anchor });
  if (candles.length === 0) return sendJson(res, 200, { symbol, timeframe, anchor, entry: null, candles: [], volume: [] });
  const entry = candles[candles.length - 1]!.close;
  const { ohlc, volume } = toChartRows(candles);
  sendJson(res, 200, { symbol, timeframe, anchor, entry, candles: ohlc, volume });
}

/** Finest stored timeframe for a symbol (best resolution for first-hit detection). */
function finestTimeframe(symbol: string): Timeframe {
  for (const tf of TIMEFRAMES) {
    if (existingPartitionYears(symbol, tf).length > 0) return tf;
  }
  return '1d';
}

type Resolution = {
  outcome: 'tp' | 'sl' | 'exhausted';
  win: boolean;
  hitTime: number | null;
  hitPrice: number | null;
  finalClose: number | null;
};

/**
 * Walk forward from the anchor on the finest available data until TP or SL is
 * hit — NOT bounded by the horizon; the scan continues through all available
 * data until a level resolves. If a single bar straddles both levels, SL is
 * assumed first (conservative). If data is exhausted with no hit, the round is
 * settled by final P&L.
 */
async function resolvePosition(
  symbol: string,
  anchor: number,
  direction: 'long' | 'short',
  tp: number,
  sl: number,
): Promise<Resolution> {
  const evalTf = finestTimeframe(symbol);
  const step = intervalMs(evalTf);
  const bounds = await getStoredBounds(symbol, evalTf);
  const dataEnd = bounds.latest ?? anchor;
  const candles = await getCandles({ symbol, timeframe: evalTf, start: anchor + step, end: dataEnd });

  let finalClose: number | null = candles.length ? candles[candles.length - 1]!.close : null;
  for (const c of candles) {
    const hitTP = direction === 'long' ? c.high >= tp : c.low <= tp;
    const hitSL = direction === 'long' ? c.low <= sl : c.high >= sl;
    if (hitSL && hitTP) return { outcome: 'sl', win: false, hitTime: c.timestamp, hitPrice: sl, finalClose };
    if (hitSL) return { outcome: 'sl', win: false, hitTime: c.timestamp, hitPrice: sl, finalClose };
    if (hitTP) return { outcome: 'tp', win: true, hitTime: c.timestamp, hitPrice: tp, finalClose };
  }
  // Exhausted with no hit: caller settles by final P&L relative to entry.
  return { outcome: 'exhausted', win: false, hitTime: null, hitPrice: null, finalClose };
}

/**
 * Resolve a Long/Short position and reveal the price action up to the hit.
 * Body: { symbol, timeframe, anchor, direction, entry, tp, sl, score }.
 */
async function handleGameResolve(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let b: any;
  try {
    b = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON body' });
  }
  const { symbol, timeframe, direction } = b;
  const anchorRaw = Number(b.anchor);
  const entry = Number(b.entry);
  const tp = Number(b.tp);
  const sl = Number(b.sl);
  if (
    !symbol ||
    !isTimeframe(timeframe) ||
    (direction !== 'long' && direction !== 'short') ||
    ![anchorRaw, entry, tp, sl].every(Number.isFinite)
  ) {
    return sendJson(res, 400, { error: 'symbol, timeframe, direction, anchor, entry, tp, sl required' });
  }

  const anchor = alignDown(anchorRaw, timeframe);
  const resolution = await resolvePosition(symbol, anchor, direction, tp, sl);

  // Expired (no TP/SL hit) is a neutral PUSH — never a win or a loss, even if
  // the position was in profit at the end. Only TP/SL hits are decisive.
  const push = resolution.outcome === 'exhausted';
  const win = resolution.outcome === 'tp';

  // Reveal the displayed timeframe up to the hit (+ margin), or to data end.
  const step = intervalMs(timeframe);
  const bounds = await getStoredBounds(symbol, timeframe);
  const dataEnd = bounds.latest ?? anchor;
  const displayEnd =
    resolution.hitTime != null
      ? Math.min(dataEnd, alignDown(resolution.hitTime, timeframe) + 20 * step)
      : dataEnd;
  const future = await getCandles({ symbol, timeframe, start: anchor + step, end: displayEnd });
  const { ohlc, volume } = toChartRows(future);

  let stats = loadStats();
  if (b.score === true) stats = push ? recordPush(symbol) : recordResult(win, symbol);

  sendJson(res, 200, {
    symbol,
    timeframe,
    anchor,
    outcome: push ? 'expired' : resolution.outcome,
    win,
    push,
    hitTime: resolution.hitTime,
    hitPrice: resolution.hitPrice,
    daysToHit:
      resolution.hitTime != null ? Math.round(((resolution.hitTime - anchor) / DAY) * 10) / 10 : null,
    displayEnd,
    candles: ohlc,
    volume,
    stats,
  });
}

async function handleGameResult(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readBody(req);
  let parsed: { win?: boolean; symbol?: string };
  try {
    parsed = JSON.parse(body);
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON body' });
  }
  if (typeof parsed.win !== 'boolean' || typeof parsed.symbol !== 'string') {
    return sendJson(res, 400, { error: 'win (boolean) and symbol (string) required' });
  }
  sendJson(res, 200, { stats: recordResult(parsed.win, parsed.symbol) });
}

// ── Router ───────────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  const p = url.pathname;
  const method = req.method ?? 'GET';

  const route = async (): Promise<void> => {
    if (p === '/api/datasets') return sendJson(res, 200, { datasets: listDatasets() });
    if (p === '/api/candles') return handleCandles(url, res);
    if (p === '/api/game/next') return handleGameNext(url, res);
    if (p === '/api/game/history') return handleGameHistory(url, res);
    if (p === '/api/game/resolve' && method === 'POST') return handleGameResolve(req, res);
    if (p === '/api/game/stats') return sendJson(res, 200, { stats: loadStats() });
    if (p === '/api/game/daily') return sendJson(res, 200, { days: listDailyStats() });
    if (p === '/api/game/result' && method === 'POST') return handleGameResult(req, res);
    if (p === '/api/game/reset' && method === 'POST') return sendJson(res, 200, { stats: resetStats() });
    if (p === '/vendor/lightweight-charts.js') return sendFile(res, LWC_PATH);

    const rel = p === '/' ? 'index.html' : p === '/game' ? 'game.html' : p.replace(/^\/+/, '');
    const filePath = path.join(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    sendFile(res, filePath);
  };

  route().catch((err) => sendJson(res, 500, { error: String(err?.message ?? err) }));
});

server.listen(PORT, () => {
  if (!fs.existsSync(LWC_PATH)) {
    process.stdout.write('⚠ lightweight-charts not found. Run `npm install` first.\n');
  }
  process.stdout.write(`\nBybit dataset viewer + game running:\n`);
  process.stdout.write(`  Browse: http://localhost:${PORT}/\n`);
  process.stdout.write(`  Game:   http://localhost:${PORT}/game\n`);
  process.stdout.write(`Reading Parquet from: ${process.env.DATA_DIR || 'data'}\n\n`);
});
