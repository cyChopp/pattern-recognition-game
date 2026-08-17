import { fmtUtc } from '../util/time.js';
import type { RateLimiter } from '../bybit/rateLimiter.js';
import { getSettings } from '../config/settings.js';

export type DatasetProgress = {
  symbol: string;
  timeframe: string;
  rangeStart: number | null;
  rangeEnd: number | null;
  cursor: number | null;
  candlesDownloaded: number;
  requests: number;
};

const isTty = Boolean(process.stdout.isTTY);

/**
 * Compact, throttled progress reporter. Redraws a single block on a TTY;
 * prints periodic lines otherwise. Kept deliberately quiet.
 */
export class ProgressReporter {
  private lastRender = 0;
  private datasetsDone = 0;
  private datasetsTotal = 0;

  constructor(
    private readonly limiter: RateLimiter,
    datasetsTotal: number,
  ) {
    this.datasetsTotal = datasetsTotal;
  }

  setDatasetsDone(n: number): void {
    this.datasetsDone = n;
  }

  private pct(p: DatasetProgress): number {
    if (p.rangeStart == null || p.rangeEnd == null || p.cursor == null) return 0;
    const span = p.rangeEnd - p.rangeStart;
    if (span <= 0) return 100;
    return Math.min(100, Math.max(0, Math.round(((p.cursor - p.rangeStart) / span) * 100)));
  }

  render(p: DatasetProgress, force = false): void {
    const now = Date.now();
    if (!force && now - this.lastRender < 1500) return;
    this.lastRender = now;

    const snap = this.limiter.snapshot();
    const settings = getSettings();
    const status = snap.extraDelayMs >= 2000 ? 'THROTTLED' : snap.extraDelayMs > 0 ? 'CAUTIOUS' : 'SAFE';

    const line =
      `[${this.datasetsDone}/${this.datasetsTotal}] ${p.symbol} ${p.timeframe}  ` +
      `${this.pct(p)}%  ` +
      `${fmtUtc(p.rangeStart)}→${fmtUtc(p.cursor)}  ` +
      `${p.candlesDownloaded.toLocaleString()} candles  ` +
      `req ${p.requests}  ` +
      `${snap.rate.toFixed(1)}/${settings.maxRequestsPerSecond}s  ` +
      `[${status}]`;

    if (isTty) process.stdout.write('\x1b[2K\r' + line);
    else process.stdout.write(line + '\n');
  }

  finishLine(): void {
    if (isTty) process.stdout.write('\n');
  }
}
