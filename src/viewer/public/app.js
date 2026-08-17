/* Local dataset viewer built on TradingView Lightweight Charts (offline). */

const $ = (id) => document.getElementById(id);
const symbolSel = $('symbol');
const tfSel = $('timeframe');
const limitSel = $('limit');
const metaEl = $('meta');
const statusEl = $('status');

let datasets = [];
let chart, candleSeries, volumeSeries, emaSeries;

const TF_ORDER = ['5m', '15m', '1h', '4h', '1d'];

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
    candleSeries.setData(data.candles);
    volumeSeries.setData(data.volume);
    EMA.update(emaSeries, data.candles);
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

  populateSymbols();
  symbolSel.addEventListener('change', () => {
    populateTimeframes();
    load();
  });
  tfSel.addEventListener('change', load);
  limitSel.addEventListener('change', load);
  $('reload').addEventListener('click', load);
  load();
}

init();
