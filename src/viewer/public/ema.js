/* Shared EMA overlay for the browse + game charts.
   Distinct colors chosen to avoid the green/red candle + TP/SL palette. */

const EMA_CONFIG = [
  { period: 20, color: '#ffd166' }, // yellow
  { period: 30, color: '#ff9f1c' }, // orange
  { period: 50, color: '#ef476f' }, // pink
  { period: 100, color: '#b892ff' }, // purple
  { period: 200, color: '#4cc9f0' }, // cyan
  { period: 300, color: '#9aa5b1' }, // grey
];

/** Exponential moving average over close. Emits a point per bar once the
    period has enough lookback (first `period-1` bars are left blank). */
function computeEMA(candles, period) {
  if (!candles || candles.length < period) return [];
  const k = 2 / (period + 1);
  const out = [];
  let prev = candles[0].close;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i].close;
    prev = i === 0 ? c : c * k + prev * (1 - k);
    if (i >= period - 1) out.push({ time: candles[i].time, value: prev });
  }
  return out;
}

/** Create one line series per EMA; returns [{cfg, series}]. */
function createEMASeries(chart) {
  return EMA_CONFIG.map((cfg) => ({
    cfg,
    series: chart.addLineSeries({
      color: cfg.color,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    }),
  }));
}

/** Recompute + push EMA data for the given candle array ({time, close}). */
function updateEMASeries(emaSeries, candles) {
  for (const { cfg, series } of emaSeries) {
    series.setData(computeEMA(candles, cfg.period));
  }
}

/** Show/hide every EMA line at once. */
function setEMAVisible(emaSeries, visible) {
  for (const { series } of emaSeries) series.applyOptions({ visible: !!visible });
}

/** Render a small colored legend into `el`. */
function buildEMALegend(el) {
  if (!el) return;
  el.innerHTML =
    '<span class="ema-title">EMA</span>' +
    EMA_CONFIG.map((c) => `<span class="ema-item"><i style="background:${c.color}"></i>${c.period}</span>`).join('');
}

window.EMA = { CONFIG: EMA_CONFIG, compute: computeEMA, createSeries: createEMASeries, update: updateEMASeries, buildLegend: buildEMALegend, setVisible: setEMAVisible };
