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
      if (d._selected) { ctx.shadowColor = 'rgba(255,255,255,0.95)'; ctx.shadowBlur = 10; }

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
      } else if (d.type === 'position') {
        const { xL, xR, yEntry, yTp, ySl } = this._c;
        if ([xL, xR, yEntry, yTp, ySl].every((v) => v != null)) {
          const L = Math.min(xL, xR), R = Math.max(xL, xR), w = Math.max(1, R - L);
          ctx.setLineDash([]);
          // Reward zone (entry↔TP) green, risk zone (entry↔SL) red.
          ctx.fillStyle = 'rgba(38,166,154,0.16)';
          ctx.fillRect(L, Math.min(yEntry, yTp), w, Math.abs(yTp - yEntry));
          ctx.fillStyle = 'rgba(239,83,80,0.16)';
          ctx.fillRect(L, Math.min(yEntry, ySl), w, Math.abs(ySl - yEntry));
          const hline = (yy, col, width) => {
            ctx.strokeStyle = col; ctx.lineWidth = width;
            ctx.beginPath(); ctx.moveTo(L, yy); ctx.lineTo(R, yy); ctx.stroke();
          };
          hline(yTp, '#26a69a', 1.5);
          hline(ySl, '#ef5350', 1.5);
          hline(yEntry, '#c9d1d9', 1);
          ctx.strokeStyle = 'rgba(139,148,158,0.5)'; ctx.lineWidth = 1;
          ctx.strokeRect(L, Math.min(yTp, ySl), w, Math.abs(ySl - yTp));
          const risk = Math.abs(d.entry - d.sl), reward = Math.abs(d.entry - d.tp);
          const rr = risk > 0 ? (reward / risk).toFixed(2) : '—';
          const rewardPct = d.entry ? ((reward / d.entry) * 100).toFixed(2) : '—';
          const riskPct = d.entry ? ((risk / d.entry) * 100).toFixed(2) : '—';
          ctx.font = '11px -apple-system, system-ui, sans-serif';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = d.dir === 'long' ? '#26a69a' : '#ef5350';
          ctx.fillText(`${d.dir === 'long' ? 'LONG' : 'SHORT'}  R:R ${rr}  +${rewardPct}% / -${riskPct}%`, L + 6, Math.min(yTp, ySl) - 4);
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
    if (d.type === 'position') {
      // Anchored to logical bar indices so the box can extend into the
      // whitespace right of the last candle (timeToCoordinate can't).
      this._c.xL = d.lStart != null ? ts.logicalToCoordinate(d.lStart) : null;
      this._c.xR = d.lEnd != null ? ts.logicalToCoordinate(d.lEnd) : null;
      this._c.yEntry = d.entry != null ? s.priceToCoordinate(d.entry) : null;
      this._c.yTp = d.tp != null ? s.priceToCoordinate(d.tp) : null;
      this._c.ySl = d.sl != null ? s.priceToCoordinate(d.sl) : null;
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
  let tool = null;            // 'trend' | 'hline' | 'vline' | 'rect' | 'pen' | 'poslong' | 'posshort' | null
  let items = [];             // { d, prim }
  let pending = null;         // in-progress two-click drawing (rect / trend)
  let penItem = null, penning = false;
  let activeDrag = null;      // in-progress handle drag on a position projection
  let selected = null;        // currently selected drawing (click to select, Delete to remove)
  let snap = (x) => x;        // price rounding (injected by the host)
  let onToolChange = null, onActivate = null;
  const HANDLE = 7;           // px hit radius for position handles
  const PICK = 6;             // px hit radius for selecting a drawing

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
    if (selected === item) selected = null;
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
    } else if (tool === 'poslong' || tool === 'posshort') {
      if (price == null || !param.point) return;
      const dir = tool === 'poslong' ? 'long' : 'short';
      const lStart = chart.timeScale().coordinateToLogical(param.point.x);
      if (lStart == null) return;
      const e = snap(price);
      add({
        type: 'position', dir,
        lStart, lEnd: lStart + 20, // default 20-bar horizon; drag the right edge to resize
        entry: e,
        tp: snap(dir === 'long' ? e * 1.02 : e * 0.98),
        sl: snap(dir === 'long' ? e * 0.99 : e * 1.01),
      });
      deactivate(); // drop to cursor so the handles are draggable immediately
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
    if (e.button !== 0) return;
    if (tool === 'pen') {
      e.preventDefault();
      try { container.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
      const p = penPoint(e);
      if (p.logical == null || p.price == null) return;
      penItem = add({ type: 'pen', points: [p], ...DRAW_STYLE.pen });
      penning = true;
      return;
    }
    if (tool == null) { // cursor mode → grab a handle, or select / deselect a drawing
      const { x, y } = localXY(e);
      const posHit = hitPosition(x, y);
      if (posHit) { select(posHit.item); beginDrag(e, posHit); return; }
      select(pickAny(x, y));
    }
  }
  function onPointerMove(e) {
    if (penning) {
      const p = penPoint(e);
      if (p.logical == null || p.price == null) return;
      penItem.d.points.push(p);
      penItem.prim.refresh();
      return;
    }
    if (activeDrag) { doDrag(e); return; }
    if (tool == null) hoverCursor(e);
  }
  function onPointerUp(e) {
    if (activeDrag) {
      try { container.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      activeDrag = null;
      applyScrollLock();
      return;
    }
    if (!penning) return;
    penning = false;
    try { container.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (penItem && penItem.d.points.length < 2) removeItem(penItem);
    penItem = null;
  }

  // ── Selection + position drag handles ──
  function coordsOf(item) { const v = item.prim._views[0]; v.update(); return v._c; }

  /** Position handle/body under (x,y), with its drag mode — positions only. */
  function hitPosition(x, y) {
    for (let i = items.length - 1; i >= 0; i--) { // topmost first
      const it = items[i];
      if (it.d.type !== 'position') continue;
      const c = coordsOf(it);
      if ([c.xL, c.xR, c.yEntry, c.yTp, c.ySl].some((v) => v == null)) continue;
      const L = Math.min(c.xL, c.xR), R = Math.max(c.xL, c.xR);
      const withinX = x >= L - HANDLE && x <= R + HANDLE;
      if (withinX && Math.abs(y - c.yEntry) <= HANDLE) return { item: it, mode: 'entry' };
      if (withinX && Math.abs(y - c.yTp) <= HANDLE) return { item: it, mode: 'tp' };
      if (withinX && Math.abs(y - c.ySl) <= HANDLE) return { item: it, mode: 'sl' };
      const yMin = Math.min(c.yEntry, c.yTp, c.ySl), yMax = Math.max(c.yEntry, c.yTp, c.ySl);
      if (Math.abs(x - R) <= HANDLE && y >= yMin - HANDLE && y <= yMax + HANDLE) return { item: it, mode: 'time' };
      if (x >= L && x <= R && y >= yMin && y <= yMax) {
        return { item: it, mode: 'body', grabLogical: chart.timeScale().coordinateToLogical(x), lStart0: it.d.lStart, lEnd0: it.d.lEnd };
      }
    }
    return null;
  }

  /** Shortest distance from point (px,py) to segment (x1,y1)-(x2,y2). */
  function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = x1 + t * dx, cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  /** Topmost drawing of any type under (x,y), or null. */
  function pickAny(x, y) {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i], d = it.d, c = coordsOf(it);
      if (d.type === 'hline') {
        if (c.y1 != null && Math.abs(y - c.y1) <= PICK) return it;
      } else if (d.type === 'vline') {
        if (c.x1 != null && Math.abs(x - c.x1) <= PICK) return it;
      } else if (d.type === 'trend') {
        if ([c.x1, c.y1, c.x2, c.y2].every((v) => v != null) && segDist(x, y, c.x1, c.y1, c.x2, c.y2) <= PICK) return it;
      } else if (d.type === 'rect') {
        if ([c.x1, c.y1, c.x2, c.y2].every((v) => v != null)) {
          const L = Math.min(c.x1, c.x2), R = Math.max(c.x1, c.x2), T = Math.min(c.y1, c.y2), B = Math.max(c.y1, c.y2);
          const nearBorder = (x >= L - PICK && x <= R + PICK && (Math.abs(y - T) <= PICK || Math.abs(y - B) <= PICK)) ||
                             (y >= T - PICK && y <= B + PICK && (Math.abs(x - L) <= PICK || Math.abs(x - R) <= PICK));
          if (nearBorder || (x >= L && x <= R && y >= T && y <= B)) return it;
        }
      } else if (d.type === 'pen') {
        const pts = c.pts || [];
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1], b = pts[k];
          if (a.x == null || b.x == null || a.y == null || b.y == null) continue;
          if (segDist(x, y, a.x, a.y, b.x, b.y) <= PICK) return it;
        }
      } else if (d.type === 'position') {
        if ([c.xL, c.xR, c.yEntry, c.yTp, c.ySl].every((v) => v != null)) {
          const L = Math.min(c.xL, c.xR), R = Math.max(c.xL, c.xR);
          const yMin = Math.min(c.yEntry, c.yTp, c.ySl), yMax = Math.max(c.yEntry, c.yTp, c.ySl);
          if (x >= L - HANDLE && x <= R + HANDLE && y >= yMin - HANDLE && y <= yMax + HANDLE) return it;
        }
      }
    }
    return null;
  }

  /** Select a drawing (or null to clear); highlights it via a glow. */
  function select(item) {
    if (selected === item) return;
    if (selected) { selected.d._selected = false; selected.prim.refresh(); }
    selected = item || null;
    if (selected) { selected.d._selected = true; selected.prim.refresh(); }
  }
  function deselect() { select(null); }

  /** Delete the selected drawing (Delete / Backspace, outside form fields). */
  function deleteSelected() {
    if (!selected) return false;
    removeItem(selected);
    return true;
  }

  function beginDrag(e, hit) {
    e.preventDefault();
    try { container.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
    activeDrag = hit;
    chart.applyOptions({ handleScroll: false, handleScale: false });
  }
  function doDrag(e) {
    const d = activeDrag.item.d;
    const { x, y } = localXY(e);
    const ts = chart.timeScale();
    if (activeDrag.mode === 'entry' || activeDrag.mode === 'tp' || activeDrag.mode === 'sl') {
      const p = series.coordinateToPrice(y);
      if (p == null) return;
      d[activeDrag.mode] = snap(p);
    } else if (activeDrag.mode === 'time') {
      const l = ts.coordinateToLogical(x);
      if (l == null) return;
      d.lEnd = Math.max(d.lStart + 1, l);
    } else if (activeDrag.mode === 'body') {
      const l = ts.coordinateToLogical(x);
      if (l == null) return;
      const dl = l - activeDrag.grabLogical;
      d.lStart = activeDrag.lStart0 + dl;
      d.lEnd = activeDrag.lEnd0 + dl;
    }
    activeDrag.item.prim.refresh();
  }
  function hoverCursor(e) {
    const { x, y } = localXY(e);
    const hit = hitPosition(x, y);
    if (hit) {
      container.style.cursor = hit.mode === 'time' ? 'ew-resize' : hit.mode === 'body' ? 'move' : 'ns-resize';
      return;
    }
    container.style.cursor = pickAny(x, y) ? 'pointer' : '';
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
    if (tool) deselect(); // a drawing tool is active → drop any selection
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
    items = []; pending = null; penItem = null; penning = false; selected = null;
  }

  function init(_chart, _series, _container, opts = {}) {
    chart = _chart; series = _series; container = _container;
    onToolChange = opts.onToolChange || null;
    onActivate = opts.onActivate || null;
    snap = opts.roundPrice || ((x) => x);
    chart.subscribeClick(onClick);
    chart.subscribeCrosshairMove(onCrosshairMove);
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape') { deselect(); deactivate(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const t = e.target;
      // Don't hijack Backspace/Delete while the user is editing a form field.
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (deleteSelected()) e.preventDefault();
    }
  }

  return { init, setTool, deactivate, clear, deleteSelected, isArmed: () => tool != null, activeTool: () => tool };
})();

window.Drawings = Drawings;
