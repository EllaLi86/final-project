// Sea-surface plots for the scrollytelling page. A classic script (like land.js), wrapped in an
// IIFE so it cannot clash with anything else. It builds its own markup inside the page's slots:
//   #global-viz  global-mean SST line, drawn as you scroll (listens to main.js's "scrolly:progress")
//   #sea-viz     trend map: year slider, play, units toggle, threshold highlight, zoom/pan, land mask
//   #cell-viz    click an ocean cell to chart its yearly SST (default: global mean); drag to scrub years
// Data: ../data/sst_meta.json, sst_trend.bin, sst_annual.bin (from export_sst_trend.py).
(() => {
const DATA = "../data/";
const MODES = {
  rate:  { limit: 0.1, unit: "°C/decade", fmt: d3.format("+.3f"), label: "Trend" },
  total: { limit: 1.0, unit: "°C",        fmt: d3.format("+.2f"), label: "Trend × years" },
};
const LAT_MIN = -80, LAT_MAX = 63, LON_MIN = 0, LON_MAX = 360;
const M = { left: 34, bottom: 22 }, SM = { top: 24, right: 12, bottom: 22, left: 46 };
const NOISY_WINDOW = 30, MAX_ZOOM = 40, LUT_SIZE = 512;
const BASELINE = [1850, 1879], ANNUAL_SCALE = 500;
const DEFAULTS = { "--div-neg-2": "#2166ac", "--div-neg-1": "#92c5de", "--div-mid": "#f7f7f7",
                   "--div-pos-1": "#f4a582", "--div-pos-2": "#b2182b", "--land": "#bdbab3" };
const $ = (id) => document.getElementById(id);
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || DEFAULTS[n];

function mount(el, html) { if (!el) return null; el.classList.remove("viz-slot"); el.innerHTML = html; return el; }
const seaEl = mount($("sea-viz"), `
  <p class="sea-sub" id="sea-subtitle"></p>
  <div class="controls">
    <button id="sea-play" type="button" aria-label="Play">▶</button>
    <label class="slider"><span>End year <strong id="sea-year-label">2014</strong></span>
      <input id="sea-year" type="range" min="1851" max="2014" step="1" value="2014"></label>
    <div class="toggle" role="radiogroup" aria-label="Units">
      <label><input type="radio" name="sea-mode" value="rate" checked> °C / decade</label>
      <label><input type="radio" name="sea-mode" value="total"> Total change (°C)</label>
    </div>
    <label class="sea-filter">Highlight cells ≥ <input id="sea-thresh" type="number" inputmode="decimal" style="width:5.5em"></label>
    <span id="sea-thresh-unit"></span>
    <button id="sea-thresh-clear" type="button">Clear</button>
    <span id="sea-thresh-stat" class="muted"></span>
  </div>
  <p class="hint">Scroll or pinch to zoom · drag to pan · double-click or use ⟲ to reset · click an ocean cell to chart it below.</p>
  <div class="sea-wrap">
    <canvas id="sea-map"></canvas><svg id="sea-axes"></svg>
    <div class="zoom-controls">
      <button type="button" id="sea-zoom-in" aria-label="Zoom in">+</button>
      <button type="button" id="sea-zoom-out" aria-label="Zoom out">−</button>
      <button type="button" id="sea-zoom-reset" aria-label="Reset zoom">⟲</button>
    </div>
    <div id="sea-tooltip" class="tooltip" hidden></div>
  </div>
  <div class="legend"><svg id="sea-legend"></svg></div>
  <p class="note" id="sea-note"></p>`);
mount($("cell-viz"), `
  <div class="series-head"><h3 id="cell-title">Global-mean SST</h3>
    <button id="cell-clear" type="button" hidden>Back to global mean</button></div>
  <p class="series-sub" id="cell-sub"></p>
  <svg id="cell-series" role="img" aria-label="Annual SST with the fitted trend line from 1850 to the selected end year"></svg>
  <p class="hint">Click or drag along the chart to move the map to that year · click any ocean cell on the map to see its yearly SST.</p>`);
mount($("global-viz"), `<svg id="global-series" role="img" aria-label="Global-mean sea-surface temperature, drawn as you scroll"></svg>`);
if (!seaEl) return;

const state = { k: 0, mode: "rate", playing: null, thresh: { rate: null, total: null } };
let meta, data, annual = null, nx, ny, xEdges, yEdges, canvas, ctx, off, offCtx;
let mapW = 0, mapH = 0, painted = false, landColor = DEFAULTS["--land"];
let transform = d3.zoomIdentity, gx, gy, landShape = null, borders = null;
let selCell = null, series = null, gState = null, gProgress = 0;

const lonX = () => d3.scaleLinear([LON_MIN, LON_MAX], [0, mapW]);
const latY = () => d3.scaleLinear([LAT_MIN, LAT_MAX], [mapH, 0]);
const wrapLon = (d) => ((d % 360) + 360) % 360;
const fmtDeg = (d, pos, neg) => { const a = +Math.abs(d).toFixed(1); return a === 0 ? "0°" : a + "°" + (d < 0 ? neg : pos); };
const edges = (c) => {                                 // cell boundaries from cell centres
  const e = [c[0] - (c[1] - c[0]) / 2];
  for (let i = 1; i < c.length; i++) e.push((c[i - 1] + c[i]) / 2);
  e.push(c[c.length - 1] + (c[c.length - 1] - c[c.length - 2]) / 2); return e;
};

const zoom = d3.zoom().scaleExtent([1, MAX_ZOOM]).on("zoom", (e) => { transform = e.transform; draw(); });
const mapSel = d3.select("#sea-map");
d3.select("#sea-zoom-in").on("click", () => mapSel.transition().duration(200).call(zoom.scaleBy, 1.5));
d3.select("#sea-zoom-out").on("click", () => mapSel.transition().duration(200).call(zoom.scaleBy, 1 / 1.5));
d3.select("#sea-zoom-reset").on("click", resetZoom);
function resetZoom() { mapSel.transition().duration(300).call(zoom.transform, d3.zoomIdentity); }

// The global line is drawn from main.js's scroll progress for the #global-scrolly block.
window.addEventListener("scrolly:progress", (e) => {
  if (e.detail.id !== "global-scrolly") return;
  gProgress = e.detail.progress; updateGlobal();
});

Promise.all([
  fetch(DATA + "sst_meta.json").then((r) => r.json()),
  fetch(DATA + "sst_trend.bin").then((r) => r.arrayBuffer()),
  fetch(DATA + "sst_annual.bin").then((r) => r.arrayBuffer()).catch(() => null),
  fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json").then((r) => r.json()).catch(() => null),
]).then(([m, buf, ab, world]) => {
  meta = m; data = new Int16Array(buf);
  nx = meta.x.length; ny = meta.y.length;
  xEdges = edges(meta.x); yEdges = edges(meta.y).map((v) => Math.max(LAT_MIN, Math.min(LAT_MAX, v)));
  if (ab) {                                            // 2° yearly cells for the click-a-cell chart
    const a = new Int16Array(ab);
    annual = a.length === meta.global_mean_sst.length * (nx >> 1) * (ny >> 1) ? a : null;
  }
  if (world && window.topojson) {                      // land outlines: ocean cells are cut off at the coast
    landShape = world.objects.land ? topojson.feature(world, world.objects.land)
                                   : topojson.merge(world, world.objects.countries.geometries);
    borders = topojson.mesh(world, world.objects.countries);
  }
  init();
}).catch((err) => {
  $("sea-note").textContent = "Could not load sea data (expected in ../data/). Open this page through a local server (python3 -m http.server).";
  console.error(err);
});

function init() {
  const slider = $("sea-year");
  slider.min = meta.years[0]; slider.max = meta.years[meta.years.length - 1]; slider.value = slider.max;
  state.k = meta.years.length - 1;
  slider.addEventListener("input", () => { stop(); setYear(+slider.value); });
  document.querySelectorAll('input[name="sea-mode"]').forEach((r) =>
    r.addEventListener("change", () => { state.mode = r.value; syncFilterUI(); render(); }));
  $("sea-play").addEventListener("click", togglePlay);

  const input = $("sea-thresh");
  input.addEventListener("input", () => {
    const v = parseFloat(input.value); state.thresh[state.mode] = Number.isFinite(v) ? v : null; render();
  });
  $("sea-thresh-clear").addEventListener("click", () => { input.value = ""; state.thresh[state.mode] = null; render(); });
  syncFilterUI();
  $("cell-clear")?.addEventListener("click", () => selectCell(null));

  off = document.createElement("canvas"); off.width = nx; off.height = ny; offCtx = off.getContext("2d");
  canvas = $("sea-map"); ctx = canvas.getContext("2d");
  const wrap = canvas.parentElement, axes = $("sea-axes");
  wrap.style.position = "relative";
  Object.assign(canvas.style, { position: "absolute", left: M.left + "px", top: "0", touchAction: "none", cursor: "grab" });
  Object.assign(axes.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" });
  d3.select(canvas).call(zoom).on("dblclick.zoom", null).on("dblclick", resetZoom);

  setupHover(); setupClick(); buildGlobal();
  new ResizeObserver(() => { layout(); buildSeries(); render(); }).observe(wrap);
  if ($("global-series")) new ResizeObserver(buildGlobal).observe($("global-series"));
}

// ---------- values, colour, filter ----------
function value(k, j, i) {
  const q = data[(k * ny + j) * nx + i];
  if (q === meta.fill) return NaN;
  const rate = q / meta.scale;
  return state.mode === "rate" ? rate : (rate / 10) * (meta.years[k] - meta.start_year);
}
function colorScale() {
  const L = MODES[state.mode].limit;
  return d3.scaleLinear().domain([-L, -L / 2, 0, L / 2, L])
    .range(["--div-neg-2", "--div-neg-1", "--div-mid", "--div-pos-1", "--div-pos-2"].map(css))
    .interpolate(d3.interpolateLab).clamp(true);
}
function syncFilterUI() {
  const th = state.thresh[state.mode];
  $("sea-thresh").value = th === null ? "" : th;
  $("sea-thresh").step = state.mode === "rate" ? 0.01 : 0.1;
  $("sea-thresh").placeholder = state.mode === "rate" ? "e.g. 0.1" : "e.g. 1";
  $("sea-thresh-unit").textContent = MODES[state.mode].unit;
}

// ---------- year / play ----------
function setYear(y) {
  state.k = Math.max(0, Math.min(meta.years.length - 1, y - meta.years[0]));
  $("sea-year").value = meta.years[state.k]; render();
}
function togglePlay() {
  if (state.playing) return stop();
  if (state.k === meta.years.length - 1) state.k = 0;
  $("sea-play").textContent = "❚❚"; $("sea-play").setAttribute("aria-label", "Pause");
  state.playing = d3.interval(() => {
    if (state.k >= meta.years.length - 1) return stop();
    setYear(meta.years[state.k + 1]);
  }, 80);
}
function stop() {
  if (!state.playing) return;
  state.playing.stop(); state.playing = null;
  $("sea-play").textContent = "▶"; $("sea-play").setAttribute("aria-label", "Play");
}

// ---------- layout ----------
function layout() {
  const wrap = canvas.parentElement, dpr = window.devicePixelRatio || 1;
  mapW = wrap.clientWidth - M.left;
  mapH = Math.round(mapW * (LAT_MAX - LAT_MIN) / (LON_MAX - LON_MIN));
  canvas.style.width = mapW + "px"; canvas.style.height = mapH + "px";
  canvas.width = Math.round(mapW * dpr); canvas.height = Math.round(mapH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  wrap.style.height = mapH + M.bottom + "px";
  const svg = d3.select("#sea-axes"); svg.selectAll("*").remove();
  const g = svg.append("g").attr("transform", `translate(${M.left},0)`);
  gx = g.append("g").attr("class", "axis").attr("transform", `translate(0,${mapH})`);
  gy = g.append("g").attr("class", "axis");
  zoom.extent([[0, 0], [mapW, mapH]]).translateExtent([[-Infinity, 0], [Infinity, mapH]]);   // longitude wraps
  transform = d3.zoomIdentity;
  d3.select(canvas).call(zoom.transform, d3.zoomIdentity);
  updateAxes();
}
function updateAxes() {
  if (!gx || !mapW) return;
  const zx = transform.rescaleX(lonX()), zy = transform.rescaleY(latY());
  gx.call(d3.axisBottom(zx).ticks(mapW < 500 ? 4 : 8).tickFormat((d) => fmtDeg(wrapLon(d), "E", "W")).tickSizeOuter(0));
  gy.call(d3.axisLeft(zy).ticks(5).tickFormat((d) => fmtDeg(d, "N", "S")).tickSizeOuter(0));
}

// ---------- render ----------
function paint(k, color) {                              // one pixel per grid cell, land transparent
  const L = MODES[state.mode].limit, lut = new Uint8ClampedArray(LUT_SIZE * 3);
  for (let n = 0; n < LUT_SIZE; n++) {
    const c = d3.rgb(color(-L + (2 * L * n) / (LUT_SIZE - 1)));
    lut[3 * n] = c.r; lut[3 * n + 1] = c.g; lut[3 * n + 2] = c.b;
  }
  const img = offCtx.createImageData(nx, ny), px = img.data, th = state.thresh[state.mode];
  const latW = Array.from(meta.y, (y) => Math.cos((y * Math.PI) / 180));
  let hit = 0, tot = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = value(k, j, i); if (Number.isNaN(v)) continue;
    const n = Math.max(0, Math.min(LUT_SIZE - 1, Math.round(((v + L) / (2 * L)) * (LUT_SIZE - 1))));
    const p = 4 * (j * nx + i), ok = th === null || v >= th;
    px[p] = lut[3 * n]; px[p + 1] = lut[3 * n + 1]; px[p + 2] = lut[3 * n + 2]; px[p + 3] = ok ? 255 : 45;
    tot += latW[j]; if (ok) hit += latW[j];
  }
  offCtx.putImageData(img, 0, 0); painted = true;
  return tot ? hit / tot : 0;
}

function draw() {
  if (!mapW || !painted) return;
  const xs = lonX(), ys = latY(), t = transform;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = landColor; ctx.fillRect(0, 0, mapW, mapH);
  ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);
  const x0 = xs(xEdges[0]), w = xs(xEdges[nx]) - x0, pad = 0.6 / t.k;
  const first = Math.floor(-t.x / t.k / mapW) - 1, last = Math.floor((mapW - t.x) / t.k / mapW) + 1;
  for (let j = 0; j < ny; j++) {                        // rows one at a time: latitude spacing is uneven
    const y0 = ys(yEdges[j + 1]), h = ys(yEdges[j]) - y0; if (h <= 0) continue;
    for (let n = first; n <= last; n++) ctx.drawImage(off, 0, j, nx, 1, x0 + n * mapW, y0, w + pad, h + pad);
  }
  ctx.restore();
  drawLand(first, last);
  updateAxes(); renderMarker();
}

// Continents and borders on top. A spherical projection rotated so longitude runs 0..360 left to
// right, because a flat x/y transform smears polygons that cross 180° (Fiji) into a horizontal streak.
function drawLand(first, last) {
  if (!landShape) return;
  const t = transform;
  const path = d3.geoPath(d3.geoEquirectangular().rotate([-180, 0]).precision(0.1)
    .scale(mapW / (2 * Math.PI)).translate([mapW / 2, latY()(0)]), ctx);
  ctx.save(); ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);
  ctx.fillStyle = landColor; ctx.strokeStyle = "rgba(70,70,70,0.6)"; ctx.lineWidth = 0.6 / t.k;
  for (let n = first; n <= last; n++) {
    ctx.save(); ctx.translate(n * mapW, 0);
    ctx.beginPath(); path(landShape); ctx.fill();
    ctx.beginPath(); path(borders); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function render() {
  if (!mapW) return;
  const k = state.k, year = meta.years[k], mode = MODES[state.mode], color = colorScale();
  landColor = css("--land");
  const frac = paint(k, color);
  const th = state.thresh[state.mode];
  $("sea-thresh-stat").textContent = th === null ? "" : `≈ ${(100 * frac).toFixed(1)}% of ocean area`;
  draw();
  const rate = meta.global_mean_trend[k], g = state.mode === "rate" ? rate : (rate / 10) * (year - meta.start_year);
  $("sea-subtitle").textContent =
    `Per-cell linear trend of annual-mean SST, fitted over ${meta.start_year}–${year} · area-weighted global mean ${mode.fmt(g)} ${mode.unit}`;
  const n = year - meta.start_year + 1;
  $("sea-note").textContent = n < NOISY_WINDOW
    ? `Only ${n} years in this fit — short-window trends are mostly year-to-year noise, so many cells hit the end of the color scale.` : "";
  renderLegend(color); updateSeries();
}

function renderLegend(color) {
  const L = MODES[state.mode].limit, svg = d3.select("#sea-legend"), w = svg.node().clientWidth, barH = 12;
  svg.selectAll("*").remove();
  const grad = svg.append("defs").append("linearGradient").attr("id", "sea-legend-grad");
  d3.range(0, 1.0001, 0.1).forEach((t) => grad.append("stop").attr("offset", t).attr("stop-color", color(-L + 2 * L * t)));
  svg.append("rect").attr("width", w).attr("height", barH).attr("rx", 3).attr("fill", "url(#sea-legend-grad)");
  const x = d3.scaleLinear([-L, L], [0, w]), th = state.thresh[state.mode];
  if (th !== null) {
    const tx = x(Math.max(-L, Math.min(L, th)));
    svg.append("line").attr("x1", tx).attr("x2", tx).attr("y1", -2).attr("y2", barH + 2).attr("stroke", "currentColor").attr("stroke-width", 2);
  }
  const ticks = [-L, -L / 2, 0, L / 2, L], fmt = state.mode === "rate" ? d3.format("+.2~f") : d3.format("+.1~f");
  svg.append("g").selectAll("text").data(ticks).join("text")
    .attr("x", (d) => x(d)).attr("y", barH + 14)
    .attr("text-anchor", (d, i) => (i === 0 ? "start" : i === 4 ? "end" : "middle"))
    .text((d, i) => (i === 0 ? "≤ " : i === 4 ? "≥ " : "") + (d === 0 ? "0" : fmt(d)));
  svg.append("text").attr("x", w / 2).attr("y", barH + 30).attr("text-anchor", "middle")
    .text(state.mode === "rate" ? "SST trend (°C per decade)" : "Warming implied by trend over the window (°C)");
}

// ---------- hover and click ----------
function cellAt(e) {
  const r = canvas.getBoundingClientRect();
  const [bx, by] = transform.invert([e.clientX - r.left, e.clientY - r.top]);
  let lon = wrapLon(lonX().invert(bx)); if (lon < xEdges[0]) lon += 360;
  const lat = latY().invert(by);
  const i = d3.bisectRight(xEdges, lon) - 1, j = d3.bisectRight(yEdges, lat) - 1;
  return i < 0 || i >= nx || j < 0 || j >= ny ? null : { i, j };
}
function setupHover() {
  const tip = $("sea-tooltip");
  canvas.addEventListener("pointermove", (e) => {
    const c = cellAt(e); if (!c) { tip.hidden = true; return; }
    const v = value(state.k, c.j, c.i), mode = MODES[state.mode], r = canvas.getBoundingClientRect();
    tip.innerHTML = `<span class="muted">${meta.x[c.i].toFixed(1)}°E, ${fmtDeg(meta.y[c.j], "N", "S")}</span><br>` +
      (Number.isNaN(v) ? "land" : `${mode.label} ${meta.start_year}–${meta.years[state.k]}: <strong>${mode.fmt(v)}</strong> ${mode.unit}`);
    tip.hidden = false;
    tip.style.left = Math.min(e.clientX - r.left + M.left + 14, canvas.parentElement.clientWidth - tip.offsetWidth - 4) + "px";
    tip.style.top = Math.max(0, e.clientY - r.top - 44) + "px";
  });
  canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
}
function setupClick() {
  canvas.addEventListener("click", (e) => {
    if (!annual) return;
    const c = cellAt(e); let next = null;                 // land or off-map -> back to global mean
    if (c && !Number.isNaN(value(meta.years.length - 1, c.j, c.i))) {
      next = { I: c.i >> 1, J: c.j >> 1 };
      if (selCell && next.I === selCell.I && next.J === selCell.J) next = null;
    }
    selectCell(next);
  });
}

// ---------- cell / global-mean line chart (#cell-viz) ----------
const anomalies = (vals) => {
  const base = d3.mean(vals.slice(BASELINE[0] - meta.start_year, BASELINE[1] - meta.start_year + 1));
  return vals.map((v) => v - base);
};
function fitLine(vals, a, b) {
  const w = vals.slice(a - meta.start_year, b - meta.start_year + 1), n = w.length, tbar = (n - 1) / 2;
  const slope = d3.sum(w, (v, t) => (t - tbar) * v) / ((n * (n * n - 1)) / 12), mid = d3.mean(w);
  return { x1: a, y1: mid - slope * tbar, x2: b, y2: mid + slope * tbar, rate: slope * 10 };
}
const cellValues = (c) => {
  const n = meta.global_mean_sst.length, nxc = nx >> 1, nyc = ny >> 1;
  return Array.from({ length: n }, (_, k) => annual[(k * nyc + c.J) * nxc + c.I] / ANNUAL_SCALE);
};
const cellLon = (c) => (meta.x[2 * c.I] + meta.x[2 * c.I + 1]) / 2;
const cellLat = (c) => (meta.y[2 * c.J] + meta.y[2 * c.J + 1]) / 2;

function buildSeries() {
  if (!meta || !meta.global_mean_sst) return;
  const svg = d3.select("#cell-series"); if (svg.empty()) return;
  svg.selectAll("*").remove();
  const W = svg.node().clientWidth, H = svg.node().clientHeight;
  const iw = W - SM.left - SM.right, ih = H - SM.top - SM.bottom;
  const first = meta.start_year, last = meta.years[meta.years.length - 1];
  const glob = anomalies(meta.global_mean_sst), main = selCell ? anomalies(cellValues(selCell)) : glob, ref = selCell ? glob : null;
  const x = d3.scaleLinear([first, last], [0, iw]);
  const y = d3.scaleLinear(d3.extent([...main, ...(ref || []), 0]), [ih, 0]).nice();
  const g = svg.append("g").attr("transform", `translate(${SM.left},${SM.top})`);
  g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`)
    .call(d3.axisBottom(x).ticks(iw < 450 ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
  g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1~f")).tickSizeOuter(0));
  g.append("text").attr("x", -SM.left).attr("y", -SM.top + 2).attr("dy", "0.7em").text(`°C vs ${BASELINE[0]}–${BASELINE[1]}`);
  g.append("line").attr("class", "zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));
  const scrub = (e) => {                                  // click/drag the chart to move the map's end year
    stop();
    const yr = Math.max(meta.years[0], Math.min(last, Math.round(x.invert(e.x))));
    if (yr !== meta.years[state.k]) setYear(yr);
  };
  g.append("rect").attr("class", "bg").attr("width", iw).attr("height", ih).call(d3.drag().on("start", scrub).on("drag", scrub));
  const now = g.append("line").attr("class", "now").attr("y1", 0).attr("y2", ih);
  const line = d3.line().x((_, k) => x(first + k)).y((v) => y(v));
  if (ref) g.append("path").attr("class", "line-ref").attr("d", line(ref));
  g.append("path").attr("class", "line-main").attr("d", line(main));
  const dots = g.append("g");
  const fitRef = ref ? g.append("line").attr("class", "fit-ref") : null;
  const fit = g.append("line").attr("class", "fit");
  series = { x, y, now, dots, fit, fitRef, main, ref };
}
function updateSeries() {
  if (!series) buildSeries();
  if (!series) return;
  const { x, y, now, dots, fit, fitRef, main, ref } = series, a = meta.start_year, b = meta.years[state.k];
  now.attr("x1", x(b)).attr("x2", x(b));
  dots.selectAll("circle").data(main.map((v, k) => [a + k, v]).filter(([yr]) => yr <= b)).join("circle")
    .attr("class", "dot").attr("r", 1.5).attr("cx", (d) => x(d[0])).attr("cy", (d) => y(d[1]));
  const f = fitLine(main, a, b);
  fit.attr("x1", x(f.x1)).attr("y1", y(f.y1)).attr("x2", x(f.x2)).attr("y2", y(f.y2));
  let sub = `Trend ${a}–${b}: ${d3.format("+.3f")(f.rate)} °C/decade`;
  if (ref) {
    const r = fitLine(ref, a, b);
    fitRef.attr("x1", x(r.x1)).attr("y1", y(r.y1)).attr("x2", x(r.x2)).attr("y2", y(r.y2));
    sub += ` · global mean (grey) ${d3.format("+.3f")(r.rate)} °C/decade`;
  }
  $("cell-sub").textContent = sub;
}
function selectCell(c) {
  if (c === selCell) return;
  selCell = c;
  $("cell-clear").hidden = c === null;
  $("cell-title").textContent = c === null ? "Global-mean SST"
    : `SST near ${Math.round(cellLon(c))}°E, ${Math.abs(Math.round(cellLat(c)))}°${cellLat(c) < 0 ? "S" : "N"} (2° cell)`;
  buildSeries(); updateSeries(); renderMarker();
}
function renderMarker() {                                 // ring on the selected cell; follows zoom/pan
  const svg = d3.select("#sea-axes"); svg.selectAll(".marker-g").remove();
  if (!selCell || !mapW) return;
  const t = transform, period = mapW * t.k;
  let sx = t.applyX(lonX()(cellLon(selCell))); sx = ((sx % period) + period) % period;
  const sy = t.applyY(latY()(cellLat(selCell)));
  if (sx > mapW || sy < 0 || sy > mapH) return;
  const g = svg.append("g").attr("class", "marker-g");
  g.append("circle").attr("class", "marker-halo").attr("cx", M.left + sx).attr("cy", sy).attr("r", 7);
  g.append("circle").attr("class", "marker").attr("cx", M.left + sx).attr("cy", sy).attr("r", 7);
}

// ---------- global-mean line, drawn by scroll (#global-viz) ----------
function buildGlobal() {
  const svg = d3.select("#global-series");
  if (svg.empty() || !meta || !meta.global_mean_sst) return;
  svg.selectAll("*").remove();
  const W = svg.node().clientWidth, H = svg.node().clientHeight, m = { top: 30, right: 20, bottom: 30, left: 48 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const vals = anomalies(meta.global_mean_sst), first = meta.start_year;
  const x = d3.scaleLinear([first, first + vals.length - 1], [0, iw]);
  const y = d3.scaleLinear(d3.extent(vals), [ih, 0]).nice();
  const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);
  g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`)
    .call(d3.axisBottom(x).ticks(iw < 450 ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
  g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1~f")).tickSizeOuter(0));
  g.append("text").attr("x", -m.left).attr("y", -m.top + 4).attr("dy", "0.7em").text(`°C vs ${BASELINE[0]}–${BASELINE[1]}`);
  g.append("line").attr("class", "zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));
  g.append("path").attr("class", "g-ghost").attr("d", d3.line().x((_, k) => x(first + k)).y((v) => y(v))(vals));
  gState = { x, y, vals, first, line: d3.line().x((_, k) => x(first + k)).y((v) => y(v)),
    path: g.append("path").attr("class", "g-line"), dot: g.append("circle").attr("class", "g-dot").attr("r", 4.5),
    label: g.append("text").attr("class", "g-label").attr("x", iw).attr("y", 14).attr("text-anchor", "end") };
  updateGlobal();
}
function updateGlobal() {
  if (!gState) return;
  const { x, y, vals, first, line, path, dot, label } = gState;
  const n = Math.max(1, Math.round(gProgress * (vals.length - 1)) + 1), i = n - 1;
  path.attr("d", line(vals.slice(0, n)));
  dot.attr("cx", x(first + i)).attr("cy", y(vals[i]));
  label.text(`${first + i}: ${d3.format("+.2f")(vals[i])} °C`);
}
})();