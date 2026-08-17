import { BybitClient } from './client.js';
import type { BybitInstrument, BybitInstrumentsResult } from './types.js';
import type { ContractInfo } from '../core/types.js';
import { retry } from '../downloader/retry.js';

/**
 * Fetch ALL linear instruments from Bybit (paginated) and index them by symbol.
 * Used to validate the configured symbols against the live universe.
 */
export async function fetchLinearInstruments(
  client: BybitClient,
): Promise<Map<string, BybitInstrument>> {
  const bySymbol = new Map<string, BybitInstrument>();
  let cursor: string | undefined;

  do {
    const params: Record<string, string | number> = { category: 'linear', limit: 1000 };
    if (cursor) params.cursor = cursor;

    const result = await retry(
      () => client.get<BybitInstrumentsResult>('/v5/market/instruments-info', params),
      { limiter: client.limiter },
    );
    for (const inst of result.list) bySymbol.set(inst.symbol, inst);
    cursor = result.nextPageCursor && result.nextPageCursor !== '' ? result.nextPageCursor : undefined;
  } while (cursor);

  return bySymbol;
}

/**
 * Classify a configured symbol against the live instrument universe. Enforces
 * the strict scope: linear + perpetual + USDT-quoted only. A symbol that is
 * missing or out of scope is returned with exists/isLinear/etc. flags so the
 * caller can mark it unavailable and continue.
 */
export function classifySymbol(
  symbol: string,
  quoteCoin: string,
  universe: Map<string, BybitInstrument>,
): ContractInfo {
  const inst = universe.get(symbol);
  if (!inst) {
    return {
      symbol,
      exists: false,
      tradable: false,
      isLinear: false,
      isPerpetual: false,
      baseCoin: '',
      quoteCoin: '',
      settleCoin: '',
      contractType: '',
      status: 'NotFound',
      launchTime: 0,
    };
  }

  const isLinear = /^Linear/i.test(inst.contractType);
  const isPerpetual = /Perpetual$/i.test(inst.contractType);
  const launchTime = Number(inst.launchTime) || 0;

  return {
    symbol,
    exists: true,
    tradable: inst.status === 'Trading',
    isLinear,
    isPerpetual,
    baseCoin: inst.baseCoin,
    quoteCoin: inst.quoteCoin,
    settleCoin: inst.settleCoin,
    contractType: inst.contractType,
    status: inst.status,
    launchTime,
  };
}

/** True only for an in-scope, tradable linear USDT perpetual. */
export function isDownloadable(info: ContractInfo, quoteCoin: string): boolean {
  return (
    info.exists &&
    info.isLinear &&
    info.isPerpetual &&
    info.quoteCoin === quoteCoin &&
    info.settleCoin === quoteCoin
  );
}
