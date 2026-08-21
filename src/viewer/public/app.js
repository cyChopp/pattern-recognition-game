/* Local dataset viewer built on TradingView Lightweight Charts (offline). */

const $ = (id) => document.getElementById(id);
const symbolSel = $('symbol');
const tfSel = $('timeframe');
const limitSel = $('limit');
const metaEl = $('meta');
const statusEl = $('status');

let datasets = [];
let chart, candleSeries, volumeSeries, emaSeries, sessions;
let lastCandles = [];

const TF_ORDER = ['5m', '15m', '1h', '4h', '1d'];

// Overlay toggles, persisted across reloads.
const showEMA = () => $('toggle-ema').checked;
const showSessions = () => $('toggle-sessions').checked;
function loadToggle(id, dflt) {
  const v = localStorage.getItem(id);
  $(id).checked = v == null ? dflt : v === '1';
}
function saveToggle(id) { localStorage.setItem(id, $(id).checked ? '1' : '0'); }

// Adapt price precision to the instrument magnitude (sub-cent assets like
// 1000PEPE would otherwise render as 0.00 on the default 2-decimal scale).
function precisionFor(p) {
  const a = Math.abs(p || 0);
  if (!isFinite(a) || a === 0) return 2;
  return Math.min(12, Math.max(2, 4 - Math.floor(Math.log10(a))));
}
function applyPriceFormat(sample) {
  const precision = precisionFor(sample);
  candleSeries.applyOptions({
    priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
  });
}
function roundPrice(p) { return Number(Number(p).toPrecision(8)); }

function setStatus(msg) {
  statusEl.textContent = msg || '';
}

function fmt(ts) {
  if (ts == null) return '—';
  return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
}

function initChart() {
  chart = LightweightCharts.createChart($('chart'), {
    layout: { background: { color: '#0e1116' }, textColor: '#d5dae1' },
    grid: {
      vertLines: { color: 'rgba(38,45,56,0.6)' },
      horzLines: { color: 'rgba(38,45,56,0.6)' },
    },
    rightPriceScale: { borderColor: '#262d38' },
    timeScale: { borderColor: '#262d38', timeVisible: true, secondsVisible: false },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    autoSize: true,
  });

  candleSeries = chart.addCandlestickSeries({
    upColor: '#26a69a',
    downColor: '#ef5350',
    borderVisible: false,
    wickUpColor: '#26a69a',
    wickDownColor: '#ef5350',
  });

  volumeSeries = chart.addHistogramSeries({
    priceFormat: { type: 'volume' },
    priceScaleId: 'vol',
  });
  // Pin volume to the bottom ~20% of the pane.
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
  emaSeries = EMA.createSeries(chart);
  EMA.buildLegend($('legend'));
  buildSessionLegend($('legend'));
  sessions = MarketSessions.create(chart, candleSeries);
}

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

function symbolsFromDatasets() {
  return [...new Set(datasets.map((d) => d.symbol))].sort();
}

function timeframesFor(symbol) {
  return datasets
    .filter((d) => d.symbol === symbol)
    .map((d) => d.timeframe)
    .sort((a, b) => TF_ORDER.indexOf(a) - TF_ORDER.indexOf(b));
}

function populateSymbols() {
  const symbols = symbolsFromDatasets();
  symbolSel.innerHTML = symbols.map((s) => `<option>${s}</option>`).join('');
  populateTimeframes();
}

function populateTimeframes() {
  const tfs = timeframesFor(symbolSel.value);
  tfSel.innerHTML = tfs.map((t) => `<option>${t}</option>`).join('');
}

function applySessionLines() {
  sessions.setData(lastCandles, tfSel.value);
  sessions.setVisible(showSessions());
}

// ── Drawing tools (trend / lines / rect / pen + long/short projections) ─────────
const DRAW_BTN = {
  trend: 'draw-trend', hline: 'draw-hline', vline: 'draw-vline',
  rect: 'draw-rect', pen: 'draw-pen', poslong: 'draw-long', posshort: 'draw-short',
};
function syncDrawButtons(tool) {
  for (const [t, id] of Object.entries(DRAW_BTN)) $(id).classList.toggle('active', t === tool);
  $('draw-cursor').classList.toggle('active', tool == null); // cursor is the "no tool" state
}
function initDrawings() {
  Drawings.init(chart, candleSeries, $('chart'), { onToolChange: syncDrawButtons, roundPrice });
  for (const [t, id] of Object.entries(DRAW_BTN)) $(id).addEventListener('click', () => Drawings.setTool(t));
  $('draw-cursor').addEventListener('click', () => Drawings.deactivate());
  $('draw-clear').addEventListener('click', () => Drawings.clear());
}

async function load() {
  const symbol = symbolSel.value;
  const timeframe = tfSel.value;
  const limit = limitSel.value;
  if (!symbol || !timeframe) return;

  setStatus('Loading…');
  metaEl.textContent = '';
  try {
    const res = await fetch(
      `/api/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}&limit=${limit}`,
    );
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    if (data.candles.length) applyPriceFormat(data.candles[data.candles.length - 1].close);
    lastCandles = data.candles;
    candleSeries.setData(data.candles);
    volumeSeries.setData(data.volume);
    EMA.update(emaSeries, data.candles);
    EMA.setVisible(emaSeries, showEMA());
    applySessionLines();
    chart.timeScale().fitContent();

    if (data.candles.length === 0) {
      setStatus('No candles stored for this dataset yet.');
    } else {
      setStatus('');
      const first = data.candles[0].time * 1000;
      const last = data.candles[data.candles.length - 1].time * 1000;
      metaEl.textContent = `${data.candles.length.toLocaleString()} candles · ${fmt(first)} → ${fmt(last)} UTC`;
    }
  } catch (err) {
    setStatus('Error: ' + err.message);
  }
}

async function init() {
  initChart();
  initDrawings();
  setStatus('Loading datasets…');
  try {
    const res = await fetch('/api/datasets');
    const data = await res.json();
    datasets = data.datasets || [];
  } catch (err) {
    setStatus('Failed to reach server: ' + err.message);
    return;
  }

  if (datasets.length === 0) {
    setStatus('No datasets found. Run `npm run data:download` first.');
    return;
  }

  loadToggle('toggle-ema', true);
  loadToggle('toggle-sessions', true);

  populateSymbols();
  symbolSel.addEventListener('change', () => {
    populateTimeframes();
    load();
  });
  tfSel.addEventListener('change', load);
  limitSel.addEventListener('change', load);
  $('reload').addEventListener('click', load);
  $('toggle-ema').addEventListener('change', () => {
    saveToggle('toggle-ema');
    EMA.setVisible(emaSeries, showEMA());
  });
  $('toggle-sessions').addEventListener('change', () => {
    saveToggle('toggle-sessions');
    sessions.setVisible(showSessions());
  });
  load();
}

init();
