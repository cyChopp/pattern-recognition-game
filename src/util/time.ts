export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Format a UTC epoch-ms timestamp as `YYYY-MM-DD HH:mm` (UTC). */
export function fmtUtc(ts: number | null | undefined): string {
  if (ts == null) return '—';
  const d = new Date(ts);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  );
}

/** UTC calendar year of an epoch-ms timestamp. */
export function utcYear(ts: number): number {
  return new Date(ts).getUTCFullYear();
}
