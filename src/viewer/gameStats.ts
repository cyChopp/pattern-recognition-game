import fs from 'node:fs';
import path from 'node:path';
import { metadataDir, ensureDir } from '../storage/partitions.js';

export type GameStats = {
  date: string | null; // YYYY-MM-DD (local) — the trading day these stats belong to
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

/** Local calendar day (YYYY-MM-DD) for a given date. */
function dayKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function statsPath(): string {
  return path.join(metadataDir(), 'game-stats.json');
}

/** Folder holding one JSON file per finished trading day. */
function historyDir(): string {
  return path.join(metadataDir(), 'game-stats-history');
}

function empty(date: string = dayKey()): GameStats {
  return {
    date,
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

function writeJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/** Read the raw stats file as-is, or null if missing/corrupt. */
function readRaw(): GameStats | null {
  const file = statsPath();
  if (!fs.existsSync(file)) return null;
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<GameStats>;
    const merged = { ...empty(), ...json };
    // Migrate a pre-daily file (no date field): attribute it to its last-update
    // day so a stale aggregate gets archived rather than counted as today.
    if (json.date == null) merged.date = merged.updatedAt ? dayKey(new Date(merged.updatedAt)) : dayKey();
    return merged;
  } catch {
    return null;
  }
}

function save(stats: GameStats): void {
  ensureDir(metadataDir());
  writeJson(statsPath(), stats);
}

/** Persist a finished day into the history folder (skips empty days). */
function archive(stats: GameStats): void {
  if (!stats.date || (stats.rounds === 0 && stats.pushes === 0)) return;
  ensureDir(historyDir());
  writeJson(path.join(historyDir(), `${stats.date}.json`), stats);
}

/**
 * Return TODAY's stats, persisted. If the stored file belongs to an earlier
 * day, archive it to the history folder first and start today fresh at zero.
 */
function currentStats(): GameStats {
  const today = dayKey();
  const raw = readRaw();
  if (raw && raw.date === today) return raw;
  if (raw) archive(raw); // roll the finished day into history
  const fresh = empty(today);
  save(fresh);
  return fresh;
}

export function loadStats(): GameStats {
  return currentStats();
}

/** Record one round's outcome and return the updated, persisted stats. */
export function recordResult(win: boolean, symbol: string): GameStats {
  const stats = currentStats();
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
  const stats = currentStats();
  stats.pushes++;
  stats.updatedAt = Date.now();
  void symbol;
  save(stats);
  return stats;
}

/** Manually clear TODAY's stats (history is left untouched). */
export function resetStats(): GameStats {
  const s = empty(dayKey());
  save(s);
  return s;
}

export type DailyStatsSummary = {
  date: string;
  rounds: number;
  wins: number;
  losses: number;
  pushes: number;
  winRate: number | null; // wins / decisive rounds, 0..1
};

function summarize(s: GameStats): DailyStatsSummary {
  return {
    date: s.date ?? 'unknown',
    rounds: s.rounds,
    wins: s.wins,
    losses: s.losses,
    pushes: s.pushes,
    winRate: s.rounds ? s.wins / s.rounds : null,
  };
}

/**
 * All archived days plus today, newest first. Lets you review the win/loss
 * ratio for any past day after the fact.
 */
export function listDailyStats(): DailyStatsSummary[] {
  const days = new Map<string, DailyStatsSummary>();
  const dir = historyDir();
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as GameStats;
        days.set(s.date ?? f.replace('.json', ''), summarize(s));
      } catch {
        /* skip corrupt file */
      }
    }
  }
  // Include today's live stats (rolls over/archives a stale file as a side effect).
  const today = currentStats();
  days.set(today.date ?? dayKey(), summarize(today));
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date));
}
