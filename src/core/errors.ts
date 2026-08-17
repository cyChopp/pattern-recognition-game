/** IP-level 403 "access too frequent". Requires a long cooldown before resuming. */
export class IpLimitError extends Error {
  constructor(message = 'Bybit IP rate limit hit (403 access too frequent)') {
    super(message);
    this.name = 'IpLimitError';
  }
}

/** HTTP 429 or Bybit retCode 10006 — endpoint rate limit. Retryable with backoff. */
export class RateLimitError extends Error {
  constructor(message = 'Bybit endpoint rate limit hit') {
    super(message);
    this.name = 'RateLimitError';
  }
}

/** Transient network / 5xx / malformed-body error. Retryable with backoff. */
export class TransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientError';
  }
}

/** A non-retryable Bybit application error (e.g. bad symbol, invalid params). */
export class BybitApiError extends Error {
  readonly retCode: number;
  constructor(retCode: number, retMsg: string) {
    super(`Bybit retCode ${retCode}: ${retMsg}`);
    this.name = 'BybitApiError';
    this.retCode = retCode;
  }
}
