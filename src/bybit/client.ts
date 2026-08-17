import { RateLimiter } from './rateLimiter.js';
import type { BybitEnvelope, RateLimitHeaders } from './types.js';
import { getSettings, type Settings } from '../config/settings.js';
import {
  BybitApiError,
  IpLimitError,
  RateLimitError,
  TransientError,
} from '../core/errors.js';
import { logger } from '../util/logger.js';

/** Bybit application retCodes that indicate an endpoint rate limit. */
const RATE_LIMIT_RET_CODES = new Set([10006, 10018]);

/**
 * Thin HTTP wrapper around Bybit's V5 public market API.
 *
 * Every outbound request passes through the shared global RateLimiter. This is
 * the ONLY place raw HTTP happens, so retry/backoff logic can classify failures
 * uniformly. Response headers feed adaptive throttling; error classes let the
 * downloader react to 403 (IP cooldown) and 429 (backoff) distinctly.
 */
export class BybitClient {
  readonly limiter: RateLimiter;
  private readonly settings: Settings;

  constructor(limiter?: RateLimiter, settings: Settings = getSettings()) {
    this.settings = settings;
    this.limiter =
      limiter ??
      new RateLimiter({
        maxRequestsPerSecond: settings.maxRequestsPerSecond,
        maxConcurrent: settings.maxConcurrentRequests,
        adaptive: settings.adaptiveThrottling,
      });
  }

  /**
   * Perform one GET against a public market endpoint. Throws a classified
   * error (IpLimitError / RateLimitError / TransientError / BybitApiError) so
   * the caller's retry layer can decide how to react. Does NOT retry itself.
   */
  async get<T>(endpoint: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(endpoint, this.settings.bybitBaseUrl);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

    const release = await this.limiter.acquire();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.settings.requestTimeoutMs);

    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } catch (err) {
        // Network-level failure: DNS, connreset, timeout/abort, etc.
        const msg = err instanceof Error ? err.message : String(err);
        throw new TransientError(`network error: ${msg}`);
      }

      const headers = parseRateLimitHeaders(res.headers);
      this.limiter.observeHeaders(headers.limit, headers.status);

      // 403 access-too-frequent → IP-level limit. Highest severity.
      if (res.status === 403) {
        const body = await safeText(res);
        if (/access too frequent/i.test(body) || /too frequent/i.test(body)) {
          throw new IpLimitError(`403: ${body.slice(0, 200)}`);
        }
        throw new TransientError(`403 (non-IP): ${body.slice(0, 200)}`);
      }

      if (res.status === 429) {
        throw new RateLimitError('HTTP 429 Too Many Requests');
      }

      if (res.status >= 500) {
        throw new TransientError(`HTTP ${res.status}`);
      }

      if (!res.ok) {
        const body = await safeText(res);
        throw new TransientError(`HTTP ${res.status}: ${body.slice(0, 200)}`);
      }

      let json: BybitEnvelope<T>;
      try {
        json = (await res.json()) as BybitEnvelope<T>;
      } catch {
        throw new TransientError('malformed JSON response');
      }

      if (json.retCode !== 0) {
        if (RATE_LIMIT_RET_CODES.has(json.retCode)) {
          throw new RateLimitError(`retCode ${json.retCode}: ${json.retMsg}`);
        }
        throw new BybitApiError(json.retCode, json.retMsg);
      }

      if (json.result === undefined || json.result === null) {
        throw new TransientError('empty result in Bybit response');
      }

      if (this.settings.rateLimitLogging && headers.limit != null) {
        logger.debug(
          `rate-limit header: limit=${headers.limit} remaining=${headers.status ?? '?'}`,
        );
      }

      return json.result;
    } finally {
      clearTimeout(timeout);
      release();
    }
  }
}

function parseRateLimitHeaders(h: Headers): RateLimitHeaders {
  const parse = (name: string): number | null => {
    const v = h.get(name);
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    limit: parse('X-Bapi-Limit'),
    status: parse('X-Bapi-Limit-Status'),
    resetTimestamp: parse('X-Bapi-Limit-Reset-Timestamp'),
  };
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
