import type { ContractInfo } from '../core/types.js';

export type ContractCheck = {
  symbol: string;
  downloadable: boolean;
  reasons: string[];
};

/**
 * Explain, for a classified symbol, why it is or isn't a valid download target.
 * Used by symbol validation to produce human-readable status.
 */
export function checkContract(info: ContractInfo, quoteCoin: string): ContractCheck {
  const reasons: string[] = [];
  if (!info.exists) reasons.push('not found in linear universe');
  if (info.exists && !info.isLinear) reasons.push(`not linear (contractType=${info.contractType})`);
  if (info.exists && !info.isPerpetual) reasons.push(`not perpetual (contractType=${info.contractType})`);
  if (info.exists && info.quoteCoin !== quoteCoin) reasons.push(`quoteCoin=${info.quoteCoin}, expected ${quoteCoin}`);
  if (info.exists && info.settleCoin !== quoteCoin) reasons.push(`settleCoin=${info.settleCoin}, expected ${quoteCoin}`);
  if (info.exists && !info.tradable) reasons.push(`status=${info.status} (not Trading)`);

  return { symbol: info.symbol, downloadable: reasons.length === 0, reasons };
}
