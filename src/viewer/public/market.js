/* NY regular-session lines for the browse chart.
   Draws a full-height vertical line at 9:30 AM America/New_York (open) and at
   4:00 PM (close) for every trading day in view, each in its own color. Rendered
   as a Lightweight-Charts v4 series primitive so the lines stay anchored to the
   time axis across pan / zoom. DST is handled via Intl, so the UTC candle stamps
   line up whether the date is in EDT or EST. */

const NY_TZ = 'America/New_York';
const OPEN_H = 9, OPEN_M = 30;   // regular session open
const CLOSE_H = 16, CLOSE_M = 0; // regular session close
const DAY = 86400;

const OPEN_COLOR = '#4cc9f0';  // cyan
const CLOSE_COLOR = '#f0b90b'; // amber

// Candle duration per timeframe (seconds). Session lines are only meaningful
// intraday; on the daily chart open+close collapse into one bar, so we skip it.
const TF_SECONDS = { '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };

const _ymdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: NY_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
});
const _offFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TZ, hour12: false, year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

/** ET calendar date [y, m, d] for an epoch-seconds instant. */
function etYMD(epochSec) {
  return _ymdFmt.format(new Date(epochSec * 1000)).split('-').map(Number);
}

/** ET-UTC offset (ms) at the given UTC instant. */
function nyOffsetMs(utcMs) {
  const p = {};
  for (const part of _offFmt.formatToParts(new Date(utcMs))) p[part.type] = part.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs;
}

/** Epoch seconds for a given ET wall-clock time on a given ET date. */
function etWallToEpochSec(y, m, d, h, min) {
  const guess = Date.UTC(y, m - 1, d, h, min);
  return Math.floor((guess - nyOffsetMs(guess)) / 1000);
}

/** Largest index whose candle.time <= t (binary search over sorted candles). */
function floorIndex(candles, t) {
  let lo = 0, hi = candles.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= t) { ans = mid; lo = mid + 1; }
    else hi = mid - 1;
  }
  return ans;
}

/**
 * Session events for the loaded candles at `timeframe`. Each event carries the
 * exact instant plus the bounding bar times used to interpolate its x-position.
 * Returns [] for daily+ timeframes or empty data.
 */
function computeEvents(candles, timeframe) {
  const tf = TF_SECONDS[timeframe];
  if (!tf || tf >= DAY || !candles || candles.length === 0) return [];

  const first = candles[0].time;
  const last = candles[candles.length - 1].time + tf;
  const events = [];
  const seen = new Set();

  for (let t = first; t <= last + DAY; t += DAY) {
    const [y, m, d] = etYMD(t);
    const key = `${y}-${m}-${d}`;
    if (seen.has(key)) continue;
    seen.add(key);

    for (const s of [
      { at: etWallToEpochSec(y, m, d, OPEN_H, OPEN_M), kind: 'open' },
      { at: etWallToEpochSec(y, m, d, CLOSE_H, CLOSE_M), kind: 'close' },
    ]) {
      if (s.at < first || s.at >= last) continue;
      const i = floorIndex(candles, s.at);
      if (i < 0 || s.at >= candles[i].time + tf) continue;
      events.push({
        at: s.at,
        kind: s.kind,
        barTime: candles[i].time,
        nextTime: i + 1 < candles.length ? candles[i + 1].time : null,
      });
    }
  }
  return events;
}

// ── Series primitive that paints all the session lines in one pass ─────────────

class SessionRenderer {
  constructor(items) { this._items = items; }
  draw(target) {
    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const H = scope.mediaSize.height;
      const W = scope.mediaSize.width;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      for (const it of this._items) {
        if (it.x < 0 || it.x > W) continue;
        ctx.strokeStyle = it.kind === 'open' ? OPEN_COLOR : CLOSE_COLOR;
        ctx.beginPath();
        ctx.moveTo(it.x, 0);
        ctx.lineTo(it.x, H);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}

class SessionPaneView {
  constructor(source) { this._s = source; this._items = []; }
  update() {
    const ts = this._s._chart ? this._s._chart.timeScale() : null;
    if (!ts) { this._items = []; return; }
    this._items = [];
    for (const e of this._s._events) {
      const x0 = ts.timeToCoordinate(e.barTime);
      if (x0 == null) continue;
      let x = x0;
      if (e.nextTime != null) {
        const x1 = ts.timeToCoordinate(e.nextTime);
        if (x1 != null) x = x0 + ((e.at - e.barTime) / (e.nextTime - e.barTime)) * (x1 - x0);
      }
      this._items.push({ x, kind: e.kind });
    }
  }
  renderer() { return new SessionRenderer(this._items); }
}

class SessionPrimitive {
  constructor() { this._events = []; this._chart = null; this._view = new SessionPaneView(this); this._requestUpdate = null; }
  attached(p) { this._chart = p.chart; this._requestUpdate = p.requestUpdate; }
  detached() { this._chart = null; this._requestUpdate = null; }
  updateAllViews() { this._view.update(); }
  paneViews() { return [this._view]; }
  setEvents(events) { this._events = events; if (this._requestUpdate) this._requestUpdate(); }
}

/** Controller bound to a chart + series. */
function createSessions(chart, series) {
  const prim = new SessionPrimitive();
  let attached = false;
  let events = [];
  return {
    /** Recompute session lines for the candles at `timeframe`. */
    setData(candles, timeframe) {
      events = computeEvents(candles, timeframe);
      prim.setEvents(events);
    },
    /** Attach/detach the overlay. */
    setVisible(on) {
      if (on && !attached) { series.attachPrimitive(prim); attached = true; }
      else if (!on && attached) { series.detachPrimitive(prim); attached = false; }
    },
  };
}

window.MarketSessions = { create: createSessions, OPEN_COLOR, CLOSE_COLOR };
