import fs from 'node:fs';
import path from 'node:path';
import { metadataDir, ensureDir } from '../storage/partitions.js';

export type GameStats = {
  rounds: number; // DECISIVE rounds only (TP or SL hit) — pushes excluded
  wins: number;
  losses: number;
  pushes: number; // expired rounds (no TP/SL hit) — do NOT affect win rate
  currentStreak: number;
  bestStreak: number;
  worstStreak: number;
  perSymbol: Record<string, { rounds: number; wins: number }>;
  updatedAt: number | null;
};

function statsPath(): string {
  return path.join(metadataDir(), 'game-stats.json');
}

function empty(): GameStats {
  return {
    rounds: 0,
    wins: 0,
    losses: 0,
    pushes: 0,
    currentStreak: 0,
    bestStreak: 0,
    worstStreak: 0,
    perSymbol: {},
    updatedAt: null,
  };
}

export function loadStats(): GameStats {
  const file = statsPath();
  if (!fs.existsSync(file)) return empty();
  try {
    return { ...empty(), ...(JSON.parse(fs.readFileSync(file, 'utf8')) as GameStats) };
  } catch {
    return empty();
  }
}

function save(stats: GameStats): void {
  ensureDir(metadataDir());
  const file = statsPath();
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(stats, null, 2));
  fs.renameSync(tmp, file);
}

/** Record one round's outcome and return the updated, persisted stats. */
export function recordResult(win: boolean, symbol: string): GameStats {
  const stats = loadStats();
  stats.rounds++;
  if (win) {
    stats.wins++;
    stats.currentStreak = stats.currentStreak >= 0 ? stats.currentStreak + 1 : 1;
    stats.bestStreak = Math.max(stats.bestStreak, stats.currentStreak);
  } else {
    stats.losses++;
    stats.currentStreak = stats.currentStreak <= 0 ? stats.currentStreak - 1 : -1;
    stats.worstStreak = Math.min(stats.worstStreak, stats.currentStreak);
  }
  const s = (stats.perSymbol[symbol] ??= { rounds: 0, wins: 0 });
  s.rounds++;
  if (win) s.wins++;
  stats.updatedAt = Date.now();
  save(stats);
  return stats;
}

/**
 * Record an EXPIRED round (neither TP nor SL hit within the available data).
 * Neutral: it does not affect wins, losses, decisive round count, or streak —
 * only the separate `pushes` tally.
 */
export function recordPush(symbol: string): GameStats {
  const stats = loadStats();
  stats.pushes++;
  stats.updatedAt = Date.now();
  void symbol;
  save(stats);
  return stats;
}

export function resetStats(): GameStats {
  const s = empty();
  save(s);
  return s;
}
