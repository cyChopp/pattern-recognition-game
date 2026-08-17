/* Chart drawing tools for the game chart — a TradingView-style tool set rendered
   as Lightweight-Charts v4 series primitives so drawings stay anchored to the
   price action across pan / zoom.

   Tools:
     • Trend line   → click two endpoints (live preview follows the crosshair).
     • H-Line       → one click places a full-width line at that price.
     • V-Line       → one click places a full-height line at that time.
     • Rectangle    → click two opposite corners.
     • Pen          → press and drag to draw freehand.
     • Esc          → cancel a pending drawing / disarm the active tool.

   Line/box drawings anchor to (time, price) so they survive timeframe changes.
   The freehand pen anchors to (logical bar index, price) for smooth sub-bar
   strokes; it is meant as an ephemeral annotation within a round.
*/

const DRAW_STYLE = {
  trend: { color: '#f0b90b', fill: null, width: 2 },
  hline: { color: '#4cc9f0', fill: null, width: 1 },
  vline: { color: '#4cc9f0', fill: null, width: 1 },
  rect:  { color: '#f0b90b', fill: 'rgba(240,185,11,0.12)', width: 1 },
  pen:   { color: '#e8ebf0', fill: null, width: 2 },
};

// ── Primitive (one per drawing) ────────────────────────────────────────────────

class DrawingRenderer {
  constructor(coords, d) { this._c = coords; this._d = d; }
  draw(target) {
    target.useMediaCoordinateSpace((scope) => {
      const ctx = scope.context;
      const W = scope.mediaSize.width;
      const H = scope.mediaSize.height;
      const d = this._d;
      const { x1, x2, y1, y2 } = this._c;
      ctx.save();
      ctx.lineWidth = d.width;
      ctx.strokeStyle = d.color;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (d.type === 'pen') {
        const pts = this._c.pts || [];
        ctx.beginPath();
        let started = false;
        for (const p of pts) {
          if (p.x == null || p.y == null) { started = false; continue; }
          if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      } else if (d.type === 'hline') {
        if (y1 != null) { ctx.beginPath(); ctx.moveTo(0, y1); ctx.lineTo(W, y1); ctx.stroke(); }
      } else if (d.type === 'vline') {
        if (x1 != null) { ctx.beginPath(); ctx.moveTo(x1, 0); ctx.lineTo(x1, H); ctx.stroke(); }
      } else if (d.type === 'trend') {
        if (x1 != null && x2 != null && y1 != null && y2 != null) {
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
      } else if (d.type === 'rect') {
        if (x1 != null && x2 != null && y1 != null && y2 != null) {
          const L = Math.min(x1, x2), T = Math.min(y1, y2);
          const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
          if (d.fill) { ctx.fillStyle = d.fill; ctx.fillRect(L, T, w, h); }
          ctx.strokeRect(L, T, w, h);
        }
      }
      ctx.restore();
    });
  }
}

class DrawingPaneView {
  constructor(source) { this._s = source; this._c = { x1: null, x2: null, y1: null, y2: null, pts: null }; }
  update() {
    const s = this._s._series;
    const ts = this._s._chart.timeScale();
    const d = this._s._d;
    if (d.type === 'pen') {
      this._c.pts = d.points.map((p) => ({
        x: ts.logicalToCoordinate(p.logical),
        y: s.priceToCoordinate(p.price),
      }));
      return;
    }
    this._c.x1 = d.t1 != null ? ts.timeToCoordinate(d.t1) : null;
    this._c.x2 = d.t2 != null ? ts.timeToCoordinate(d.t2) : null;
    this._c.y1 = d.price1 != null ? s.priceToCoordinate(d.price1) : null;
    this._c.y2 = d.price2 != null ? s.priceToCoordinate(d.price2) : null;
  }
  renderer() { return new DrawingRenderer(this._c, this._s._d); }
}

class DrawingPrimitive {
  constructor(d) { this._d = d; this._views = [new DrawingPaneView(this)]; this._requestUpdate = null; }
  attached(p) { this._chart = p.chart; this._series = p.series; this._requestUpdate = p.requestUpdate; }
  detached() { this._requestUpdate = null; }
  updateAllViews() { this._views.forEach((v) => v.update()); }
  paneViews() { return this._views; }
  refresh() { if (this._requestUpdate) this._requestUpdate(); }
}

// ── Controller ─────────────────────────────────────────────────────────────────

const Drawings = (() => {
  let chart = null, series = null, container = null;
  let tool = null;            // 'trend' | 'hline' | 'vline' | 'rect' | 'pen' | null
  let items = [];             // { d, prim }
  let pending = null;         // in-progress two-click drawing (rect / trend)
  let penItem = null, penning = false;
  let onToolChange = null, onActivate = null;

  function priceAtPoint(y) { return y != null ? series.coordinateToPrice(y) : null; }
  function timeAtPoint(param) {
    if (param.time != null) return param.time;
    return param.point ? chart.timeScale().coordinateToTime(param.point.x) : null;
  }
  function localXY(e) {
    const r = container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function add(d) {
    const prim = new DrawingPrimitive(d);
    series.attachPrimitive(prim);
    const item = { d, prim };
    items.push(item);
    return item;
  }
  function removeItem(item) {
    if (!item) return;
    series.detachPrimitive(item.prim);
    items = items.filter((x) => x !== item);
  }

  // ── Click-based tools (trend / hline / vline / rect) ──
  function onClick(param) {
    if (!tool || tool === 'pen' || !param.point) return;
    const price = priceAtPoint(param.point.y);
    const time = timeAtPoint(param);
    if (tool === 'hline') {
      if (price != null) add({ type: 'hline', price1: price, ...DRAW_STYLE.hline });
    } else if (tool === 'vline') {
      if (time != null) add({ type: 'vline', t1: time, ...DRAW_STYLE.vline });
    } else if (tool === 'rect' || tool === 'trend') {
      if (price == null || time == null) return;
      if (!pending) {
        pending = add({ type: tool, t1: time, price1: price, t2: time, price2: price, ...DRAW_STYLE[tool] });
      } else {
        pending.d.t2 = time; pending.d.price2 = price; pending.prim.refresh();
        pending = null;
      }
    }
  }
  function onCrosshairMove(param) {
    if (!pending || !param.point) return;
    const price = priceAtPoint(param.point.y);
    const time = timeAtPoint(param);
    if (price == null || time == null) return;
    pending.d.t2 = time; pending.d.price2 = price; pending.prim.refresh();
  }

  // ── Freehand pen (pointer drag) ──
  function penPoint(e) {
    const { x, y } = localXY(e);
    return { logical: chart.timeScale().coordinateToLogical(x), price: series.coordinateToPrice(y) };
  }
  function onPointerDown(e) {
    if (tool !== 'pen' || e.button !== 0) return;
    e.preventDefault();
    try { container.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
    const p = penPoint(e);
    if (p.logical == null || p.price == null) return;
    penItem = add({ type: 'pen', points: [p], ...DRAW_STYLE.pen });
    penning = true;
  }
  function onPointerMove(e) {
    if (!penning) return;
    const p = penPoint(e);
    if (p.logical == null || p.price == null) return;
    penItem.d.points.push(p);
    penItem.prim.refresh();
  }
  function onPointerUp(e) {
    if (!penning) return;
    penning = false;
    try { container.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (penItem && penItem.d.points.length < 2) removeItem(penItem);
    penItem = null;
  }

  // ── Tool / state management ──
  function cancelPending() {
    if (pending) { removeItem(pending); pending = null; }
    if (penning || penItem) { removeItem(penItem); penning = false; penItem = null; }
  }
  function applyScrollLock() {
    // The pen drives its own drag; the chart must not pan/zoom while it's active.
    const locked = tool === 'pen';
    chart.applyOptions({ handleScroll: !locked, handleScale: !locked });
  }
  function setCursor() { if (container) container.style.cursor = tool ? 'crosshair' : ''; }

  function setTool(next) {
    tool = tool === next ? null : next;
    cancelPending();
    applyScrollLock();
    setCursor();
    if (tool && onActivate) onActivate();
    if (onToolChange) onToolChange(tool);
    return tool;
  }
  function deactivate() {
    if (!tool && !pending && !penning) return;
    tool = null;
    cancelPending();
    applyScrollLock();
    setCursor();
    if (onToolChange) onToolChange(tool);
  }
  function clear() {
    for (const it of items) series.detachPrimitive(it.prim);
    items = []; pending = null; penItem = null; penning = false;
  }

  function init(_chart, _series, _container, opts = {}) {
    chart = _chart; series = _series; container = _container;
    onToolChange = opts.onToolChange || null;
    onActivate = opts.onActivate || null;
    chart.subscribeClick(onClick);
    chart.subscribeCrosshairMove(onCrosshairMove);
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') deactivate(); });
  }

  return { init, setTool, deactivate, clear, isArmed: () => tool != null, activeTool: () => tool };
})();

window.Drawings = Drawings;
