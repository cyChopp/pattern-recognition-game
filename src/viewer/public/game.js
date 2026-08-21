/* Long/Short position training game on TradingView Lightweight Charts (offline).
   Place entry/TP/SL, adjust R:R; on Reveal the server walks the finest data
   forward until TP or SL is hit — that outcome drives the win rate. */

const $ = (id) => document.getElementById(id);
const symbolSel = $('symbol');
const tfSel = $('timeframe');
const horizonSel = $('horizon');
const verdictEl = $('verdict');
const hintEl = $('hint');
const LS = LightweightCharts;
const TF_ORDER = ['5m', '15m', '1h', '4h', '1d'];
// Candle duration per timeframe (ms) — used to step the anchor forward one bar.
const TF_MS = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };

let datasets = [];
let chart, candleSeries, volumeSeries, emaSeries, sessions;
let entryLine = null, tpLine = null, slLine = null;
let armed = null; // 'tp' | 'sl' | null

// Overlay toggles, persisted across reloads.
const showEMA = () => $('toggle-ema').checked;
const showSessions = () => $('toggle-sessions').checked;
function loadToggle(id, dflt) {
  const v = localStorage.getItem(id);
  $(id).checked = v == null ? dflt : v === '1';
}
function saveToggle(id) { localStorage.setItem(id, $(id).checked ? '1' : '0'); }

// Push the currently displayed candles into the overlays and honor the toggles.
function applyOverlays(candles) {
  EMA.update(emaSeries, candles);
  EMA.setVisible(emaSeries, showEMA());
  sessions.setData(candles, tfSel.value);
  sessions.setVisible(showSessions());
}

const round = {
  active: false, revealed: false, symbol: null, anchor: null, horizon: '1m',
  direction: 'long', entry: null, tp: null, sl: null,
  history: [], historyVolume: [], revealEnd: null, hitTime: null, outcome: null,
};

function setHint(html) { hintEl.innerHTML = html || ''; hintEl.style.display = html ? 'block' : 'none'; }
function roundPrice(p) { return Number(Number(p).toPrecision(8)); }

// Price display precision adapts to the instrument's magnitude so sub-cent
// assets (e.g. 1000PEPE) don't collapse to 0.00.
let pricePrecision = 2;
function precisionFor(p) {
  const a = Math.abs(p || 0);
  if (!isFinite(a) || a === 0) return 2;
  return Math.min(12, Math.max(2, 4 - Math.floor(Math.log10(a))));
}
function applyPriceFormat(sample) {
  pricePrecision = precisionFor(sample);
  candleSeries.applyOptions({
    priceFormat: { type: 'price', precision: pricePrecision, minMove: Math.pow(10, -pricePrecision) },
  });
}
function fmtPrice(p) {
  if (p == null || !isFinite(p)) return '—';
  return Number(p).toFixed(pricePrecision);
}

// ── Chart ─────────────────────────────────────────────────────────────────────

// Append NY-session swatches to the EMA legend (dashed = vertical session line).
function buildSessionLegend(el) {
  if (!el) return;
  el.insertAdjacentHTML(
    'beforeend',
    '<span class="ema-title">NY</span>' +
      `<span class="ema-item"><i class="vline" style="background:${MarketSessions.OPEN_COLOR}"></i>Open 9:30</span>` +
      `<span class="ema-item"><i class="vline" style="background:${MarketSessions.CLOSE_COLOR}"></i>Close 16:00</span>`,
  );
}

function initChart() {
  chart = LS.createChart($('chart'), {
    layout: { background: { color: '#0e1116' }, textColor: '#d5dae1' },
    grid: { vertLines: { color: 'rgba(38,45,56,0.6)' }, horzLines: { color: 'rgba(38,45,56,0.6)' } },
    rightPriceScale: { borderColor: '#262d38' },
    timeScale: { borderColor: '#262d38', timeVisible: true, secondsVisible: false },
    crosshair: { mode: LS.CrosshairMode.Normal },
    autoSize: true,
  });
  candleSeries = chart.addCandlestickSeries({
    upColor: '#26a69a', downColor: '#ef5350', borderVisible: false,
    wickUpColor: '#26a69a', wickDownColor: '#ef5350',
  });
  volumeSeries = chart.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol' });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
  emaSeries = EMA.createSeries(chart);
  EMA.buildLegend($('legend'));
  buildSessionLegend($('legend'));
  sessions = MarketSessions.create(chart, candleSeries);

  chart.subscribeClick((param) => {
    if (!round.active || round.revealed || !armed || !param.point) return;
    const price = candleSeries.coordinateToPrice(param.point.y);
    if (price == null) return;
    if (armed === 'tp') setTP(roundPrice(price), false);
    else setSL(roundPrice(price));
    disarm();
  });
}

function setView(from, to) { chart.timeScale().setVisibleLogicalRange({ from, to }); }
function clearLine(l) { if (l) candleSeries.removePriceLine(l); return null; }

function drawLines() {
  entryLine = clearLine(entryLine);
  tpLine = clearLine(tpLine);
  slLine = clearLine(slLine);
  if (round.entry != null)
    entryLine = candleSeries.createPriceLine({ price: round.entry, color: '#8b949e', lineWidth: 1, lineStyle: LS.LineStyle.Dashed, axisLabelVisible: true, title: 'entry' });
  if (round.tp != null)
    tpLine = candleSeries.createPriceLine({ price: round.tp, color: '#26a69a', lineWidth: 2, axisLabelVisible: true, title: 'TP' });
  if (round.sl != null)
    slLine = candleSeries.createPriceLine({ price: round.sl, color: '#ef5350', lineWidth: 2, axisLabelVisible: true, title: 'SL' });
}

function setMarkers(extra = []) {
  const m = [];
  if (round.anchor != null)
    m.push({ time: Math.floor(round.anchor / 1000), position: 'aboveBar', color: '#f0b90b', shape: 'arrowDown', text: 'now' });
  candleSeries.setMarkers(m.concat(extra));
}

// ── Position math ─────────────────────────────────────────────────────────────

function setDirection(dir) {
  round.direction = dir;
  $('long').classList.toggle('active', dir === 'long');
  $('short').classList.toggle('active', dir === 'short');
  updateReadout();
}

function setEntry(v) { round.entry = isFinite(v) ? v : null; $('entry').value = round.entry ?? ''; drawLines(); updateReadout(); }
function setTP(v, fromRR) { round.tp = isFinite(v) ? v : null; $('tp').value = round.tp ?? ''; drawLines(); if (!fromRR) updateReadout(); enableReveal(); }
function setSL(v) {
  round.sl = isFinite(v) ? v : null; $('sl').value = round.sl ?? ''; drawLines();
  const rr = parseFloat($('rr').value);
  if (isFinite(rr) && rr > 0 && round.entry != null && round.sl != null) applyRR(rr); // keep R constant
  updateReadout(); enableReveal();
}
function applyRR(rr) {
  if (round.entry == null || round.sl == null) return;
  const risk = Math.abs(round.entry - round.sl);
  const tp = round.direction === 'long' ? round.entry + rr * risk : round.entry - rr * risk;
  setTP(roundPrice(tp), true);
}

function updateReadout() {
  const { entry, tp, sl } = round;
  const risk = entry != null && sl != null ? Math.abs(entry - sl) : null;
  const reward = entry != null && tp != null ? Math.abs(entry - tp) : null;
  $('risk-pct').textContent = risk != null && entry ? (risk / entry * 100).toFixed(2) + '%' : '—';
  $('reward-pct').textContent = reward != null && entry ? (reward / entry * 100).toFixed(2) + '%' : '—';
  const rr = risk && reward != null ? reward / risk : null;
  $('rr-val').textContent = rr != null ? rr.toFixed(2) : '—';
  if (rr != null && document.activeElement !== $('rr')) $('rr').value = rr.toFixed(2);
  enableReveal();
}

function enableReveal() {
  const ok = round.active && !round.revealed &&
    round.entry != null && round.tp != null && round.sl != null &&
    Math.abs(round.entry - round.sl) > 0;
  $('reveal').disabled = !ok;
}

function arm(which) { armed = which; if (which) Drawings.deactivate(); $('pick-tp').classList.toggle('armed', which === 'tp'); $('pick-sl').classList.toggle('armed', which === 'sl'); if (which) setHint(`Click the chart to set <b>${which.toUpperCase()}</b>.`); }
function disarm() { arm(null); }

// ── Data / rounds ─────────────────────────────────────────────────────────────

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data;
}

async function loadHistory() {
  const data = await fetchJson(`/api/game/history?symbol=${round.symbol}&timeframe=${tfSel.value}&anchor=${round.anchor}`);
  round.history = data.candles;
  round.historyVolume = data.volume;
  const sample = data.entry ?? (data.candles.length ? data.candles[data.candles.length - 1].close : null);
  if (sample != null) applyPriceFormat(sample);
  if (round.entry == null && data.entry != null) setEntry(roundPrice(data.entry));
  candleSeries.setData(data.candles);
  volumeSeries.setData(data.volume);
  applyOverlays(data.candles);
  setMarkers();
  drawLines();
  setView(Math.max(0, round.history.length - 350), round.history.length - 1 + 8);
}

async function nextRound() {
  verdictEl.textContent = ''; verdictEl.className = 'verdict';
  Object.assign(round, { active: false, revealed: false, entry: null, tp: null, sl: null, revealEnd: null, hitTime: null, outcome: null });
  $('tp').value = ''; $('sl').value = ''; $('rr').value = '';
  Drawings.clear();
  disarm();
  $('reveal').disabled = true;
  round.symbol = symbolSel.value;
  round.horizon = horizonSel.value;
  setHint('Loading round…');
  try {
    const nxt = await fetchJson(`/api/game/next?symbol=${round.symbol}&horizon=${round.horizon}`);
    round.anchor = nxt.anchor;
    await loadHistory();
    round.active = true;
    setHint(`<b>${round.symbol}</b> — place your ${round.direction.toUpperCase()} position (entry/TP/SL), then <b>Reveal</b>.`);
  } catch (err) { setHint('Error: ' + err.message); }
}

/** Latest stored candle timestamp (epoch ms) for a symbol + timeframe, or null. */
function latestFor(symbol, timeframe) {
  const d = datasets.find((x) => x.symbol === symbol && x.timeframe === timeframe);
  return d ? d.latest : null;
}

/**
 * Reveal the next candle: move the anchor ("now") forward by one bar of the
 * selected timeframe, re-load the history, and re-anchor the entry to the new
 * latest close. Only available before the round is revealed.
 */
async function advanceCandle() {
  if (!round.active) return;
  const step = TF_MS[tfSel.value];
  if (!step) return;
  const latest = latestFor(round.symbol, tfSel.value);

  // After the reveal: keep walking the revealed future forward one bar at a time
  // (the outcome markers stay put; you just see what happened next).
  if (round.revealed) {
    if (round.revealEnd == null) return;
    if (latest != null && round.revealEnd >= latest) {
      setHint('No more candles available at this timeframe.');
      return;
    }
    round.revealEnd = latest != null ? Math.min(round.revealEnd + step, latest) : round.revealEnd + step;
    try {
      const seg = await fetchJson(`/api/candles?symbol=${round.symbol}&timeframe=${tfSel.value}&start=${round.anchor}&end=${round.revealEnd}`);
      renderReveal(seg.candles, seg.volume);
    } catch (err) { setHint('Error: ' + err.message); }
    return;
  }

  // Before the reveal: move "now" (the anchor) forward one bar.
  const aligned = Math.floor(round.anchor / step) * step;
  const next = aligned + step;
  if (latest != null && next > latest) {
    setHint('No more candles available at this timeframe.');
    return;
  }
  round.anchor = next;
  round.entry = null; // re-anchor entry to the new latest close in loadHistory
  try {
    await loadHistory();
    setHint(`Advanced one <b>${tfSel.value}</b> candle. Place your ${round.direction.toUpperCase()} position, then <b>Reveal</b>.`);
  } catch (err) { setHint('Error: ' + err.message); }
}

async function reveal() {
  if ($('reveal').disabled) return;
  setHint('Walking the market forward until TP or SL is hit…');
  try {
    const data = await fetchJson('/api/game/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: round.symbol, timeframe: tfSel.value, anchor: round.anchor,
        direction: round.direction, entry: round.entry, tp: round.tp, sl: round.sl, score: true,
      }),
    });
    round.revealed = true;
    round.revealEnd = data.displayEnd;
    round.hitTime = data.hitTime;
    round.outcome = data.outcome;
    renderReveal(data.candles, data.volume);
    renderStats(data.stats);

    if (data.push) {
      verdictEl.textContent = '— PUSH — expired (no TP/SL hit)';
      verdictEl.className = 'verdict push';
      setHint(`${round.direction.toUpperCase()} · neither TP nor SL was hit in the available data — this round does <b>not</b> count toward win rate. Click <b>Next</b>.`);
    } else {
      const label = data.outcome === 'tp' ? 'TP hit' : 'SL hit';
      verdictEl.textContent = data.win ? `✔ WIN — ${label}` : `✗ LOSS — ${label}`;
      verdictEl.className = 'verdict ' + (data.win ? 'win' : 'loss');
      const when = data.daysToHit != null ? `${data.daysToHit} days later` : '';
      setHint(`${round.direction.toUpperCase()} · ${label} ${when}. Click <b>Next</b> for a new round.`);
    }
  } catch (err) { setHint('Error: ' + err.message); }
}

function renderReveal(futureCandles, futureVolume) {
  const allCandles = round.history.concat(futureCandles);
  candleSeries.setData(allCandles);
  volumeSeries.setData(round.historyVolume.concat(futureVolume));
  applyOverlays(allCandles);
  drawLines();
  const hitMarker = round.hitTime != null
    ? [{ time: Math.floor(round.hitTime / 1000), position: round.outcome === 'tp' ? 'belowBar' : 'aboveBar',
         color: round.outcome === 'tp' ? '#26a69a' : '#ef5350', shape: round.outcome === 'tp' ? 'arrowUp' : 'arrowDown',
         text: round.outcome === 'tp' ? 'TP' : 'SL' }]
    : [];
  setMarkers(hitMarker);
  const total = round.history.length + futureCandles.length;
  setView(Math.max(0, round.history.length - 150), total - 1 + 8);
}

async function onTimeframeChange() {
  if (!round.active && !round.revealed) return;
  try {
    await loadHistory();
    if (round.revealed && round.revealEnd != null) {
      const seg = await fetchJson(`/api/candles?symbol=${round.symbol}&timeframe=${tfSel.value}&start=${round.anchor}&end=${round.revealEnd}`);
      renderReveal(seg.candles, seg.volume);
    }
  } catch (err) { setHint('Error: ' + err.message); }
}

// ── Stats ─────────────────────────────────────────────────────────────────────

function renderStats(s) {
  $('s-rounds').textContent = s.rounds;
  $('s-wins').textContent = s.wins;
  $('s-losses').textContent = s.losses;
  if ($('s-push')) $('s-push').textContent = s.pushes ?? 0;
  const acc = s.rounds ? Math.round((s.wins / s.rounds) * 100) : null;
  $('s-acc').textContent = acc == null ? '—' : acc + '%';
  const st = s.currentStreak;
  $('s-streak').textContent = st === 0 ? '0' : st > 0 ? `W${st}` : `L${-st}`;
  $('s-best').textContent = s.bestStreak;
  $('s-fill').style.width = (acc ?? 0) + '%';
}

// ── Bootstrap ─────────────────────────────────────────────────────────────────

function symbolsFromDatasets() { return [...new Set(datasets.map((d) => d.symbol))].sort(); }
function timeframesFor(symbol) {
  return datasets.filter((d) => d.symbol === symbol).map((d) => d.timeframe).sort((a, b) => TF_ORDER.indexOf(a) - TF_ORDER.indexOf(b));
}
function populateSymbols() { symbolSel.innerHTML = symbolsFromDatasets().map((s) => `<option>${s}</option>`).join(''); populateTimeframes(); }
function populateTimeframes() {
  const tfs = timeframesFor(symbolSel.value); const prev = tfSel.value;
  tfSel.innerHTML = tfs.map((t) => `<option>${t}</option>`).join('');
  if (tfs.includes(prev)) tfSel.value = prev;
}

// ── Drawing tools ───────────────────────────────────────────────────────────────

const DRAW_BTN = { trend: 'draw-trend', hline: 'draw-hline', vline: 'draw-vline', rect: 'draw-rect', pen: 'draw-pen', poslong: 'draw-long', posshort: 'draw-short' };
function syncDrawButtons(tool) {
  for (const [t, id] of Object.entries(DRAW_BTN)) $(id).classList.toggle('active', t === tool);
  $('draw-cursor').classList.toggle('active', tool == null); // cursor is the "no tool" state
}
function initDrawings() {
  Drawings.init(chart, candleSeries, $('chart'), {
    onToolChange: syncDrawButtons,
    onActivate: disarm, // turning on a drawing tool cancels a pending TP/SL pick
    roundPrice, // keep projection prices at the instrument's display precision
  });
  for (const [t, id] of Object.entries(DRAW_BTN)) $(id).addEventListener('click', () => Drawings.setTool(t));
  $('draw-cursor').addEventListener('click', () => Drawings.deactivate());
  $('draw-clear').addEventListener('click', () => Drawings.clear());
}

async function init() {
  initChart();
  initDrawings();
  try {
    datasets = (await fetchJson('/api/datasets')).datasets || [];
    renderStats((await fetchJson('/api/game/stats')).stats);
  } catch (err) { setHint('Failed to reach server: ' + err.message); return; }
  if (datasets.length === 0) { setHint('No datasets found. Run <b>npm run data:download</b> first.'); return; }
  loadToggle('toggle-ema', true);
  loadToggle('toggle-sessions', true);
  populateSymbols();

  $('toggle-ema').addEventListener('change', () => {
    saveToggle('toggle-ema');
    EMA.setVisible(emaSeries, showEMA());
  });
  $('toggle-sessions').addEventListener('change', () => {
    saveToggle('toggle-sessions');
    sessions.setVisible(showSessions());
  });

  symbolSel.addEventListener('change', () => { populateTimeframes(); nextRound(); });
  horizonSel.addEventListener('change', nextRound);
  tfSel.addEventListener('change', onTimeframeChange);
  $('next').addEventListener('click', nextRound);
  $('step').addEventListener('click', advanceCandle);
  $('reveal').addEventListener('click', reveal);
  $('long').addEventListener('click', () => setDirection('long'));
  $('short').addEventListener('click', () => setDirection('short'));
  $('pick-tp').addEventListener('click', () => arm(armed === 'tp' ? null : 'tp'));
  $('pick-sl').addEventListener('click', () => arm(armed === 'sl' ? null : 'sl'));
  $('entry').addEventListener('input', (e) => setEntry(parseFloat(e.target.value)));
  $('tp').addEventListener('input', (e) => setTP(parseFloat(e.target.value), false));
  $('sl').addEventListener('input', (e) => setSL(parseFloat(e.target.value)));
  $('rr').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (isFinite(v) && v > 0) applyRR(v); });
  $('reset').addEventListener('click', async () => { renderStats((await fetchJson('/api/game/reset', { method: 'POST' })).stats); });

  setDirection('long');
  nextRound();
}

init();
