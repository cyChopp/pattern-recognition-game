import fs from 'node:fs';
import path from 'node:path';

export type Settings = {
  bybitBaseUrl: string;
  maxRequestsPerSecond: number;
  maxConcurrentRequests: number;
  requestTimeoutMs: number;
  adaptiveThrottling: boolean;
  rateLimitLogging: boolean;
  cooldownOnIpLimitMs: number;
  klinePageLimit: number;
  dataDir: string;
};

/** Load a minimal `.env` (KEY=VALUE lines) without adding a dependency. */
function loadDotEnv(): void {
  const file = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return v === 'true' || v === '1';
}

let cached: Settings | null = null;

export function getSettings(): Settings {
  if (cached) return cached;
  loadDotEnv();

  // Hard safety clamps so config can never push us into unsafe territory.
  const rps = Math.min(Math.max(num('MAX_REQUESTS_PER_SECOND', 2), 0.1), 5);
  const concurrency = Math.min(Math.max(Math.floor(num('MAX_CONCURRENT_REQUESTS', 1)), 1), 2);
  const cooldown = Math.max(num('COOLDOWN_ON_IP_LIMIT_MS', 600_000), 600_000);
  const pageLimit = Math.min(Math.max(Math.floor(num('KLINE_PAGE_LIMIT', 1000)), 1), 1000);

  cached = {
    bybitBaseUrl: process.env.BYBIT_BASE_URL || 'https://api.bybit.com',
    maxRequestsPerSecond: rps,
    maxConcurrentRequests: concurrency,
    requestTimeoutMs: num('REQUEST_TIMEOUT', 30_000),
    adaptiveThrottling: bool('ENABLE_ADAPTIVE_THROTTLING', true),
    rateLimitLogging: bool('ENABLE_RATE_LIMIT_LOGGING', true),
    cooldownOnIpLimitMs: cooldown,
    klinePageLimit: pageLimit,
    dataDir: path.resolve(process.cwd(), process.env.DATA_DIR || 'data'),
  };
  return cached;
}
