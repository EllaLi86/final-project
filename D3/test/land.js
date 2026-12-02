// Land warming trend map (Plot 3). Separate from main.js.
// Data comes from export_land_trend.py (land cells only, 1°×1°, MIROC6 `tas`):
//   land_trend.bin  int16 (trend_years × cells)  per-cell slope over 1850..Y, milli-°C/decade
//   land_temp.bin   int16 (years × cells)        annual-mean temperature, centi-°C
//
// Everything is wrapped in an IIFE because main.js declares top-level const/let names
// (state, meta, zoom, draw, ...) that share one global scope with any other classic script.
// Without the wrapper, a repeated name would be a SyntaxError and neither plot would work.
(() => {
const DATA = "../data/";            // land_* files: D3/data/ is one level above D3/test/
const MODES = {
  rate:  { limit: 0.3, unit: "°C/decade", fmt: d3.format("+.3f"), label: "Trend" },
  total: { limit: 3,   unit: "°C",        fmt: d3.format("+.2f"), label: "Trend × years" },
};
const NX = 360, NY = 180;                   // 1° grid, lon -180..180, lat -90..90
const M = { left: 34, bottom: 22 };         // room for axis labels around the map
const SM = { top: 24, right: 12, bottom: 22, left: 46 };
const MAX_ZOOM = 40, LUT_SIZE = 512, NOISY_WINDOW = 30;
const BASELINE = [1850, 1879];              // chart anomalies are relative to this period

// Nearest of these within 400 km is shown as "near <city>". Add more rows freely.
const CITIES = [["New York",40.71,-74.0],["Los Angeles",34.05,-118.24],["San Diego",32.72,-117.16],["Toronto",43.65,-79.38],
 ["Anchorage",61.22,-149.9],["Mexico City",19.43,-99.13],["Bogotá",4.71,-74.07],["Lima",-12.05,-77.04],["São Paulo",-23.55,-46.63],
 ["Buenos Aires",-34.6,-58.38],["London",51.51,-0.13],["Paris",48.86,2.35],["Madrid",40.42,-3.7],["Berlin",52.52,13.4],
 ["Moscow",55.76,37.62],["Istanbul",41.01,28.98],["Cairo",30.04,31.24],["Lagos",6.52,3.38],["Nairobi",-1.29,36.82],
 ["Johannesburg",-26.2,28.05],["Cape Town",-33.92,18.42],["Tehran",35.69,51.39],["Riyadh",24.71,46.68],["Karachi",24.86,67.01],
 ["Delhi",28.61,77.21],["Mumbai",19.08,72.88],["Dhaka",23.81,90.41],["Bangkok",13.76,100.5],["Jakarta",-6.2,106.85],
 ["Beijing",39.9,116.4],["Shanghai",31.23,121.47],["Seoul",37.57,126.98],["Tokyo",35.68,139.69],["Perth",-31.95,115.86],["Sydney",-33.87,151.21]];

const $ = (id) => document.getElementById(id);
const DEFAULTS = { "--div-neg-2": "#2166ac", "--div-neg-1": "#92c5de", "--div-mid": "#f7f7f7",
                   "--div-pos-1": "#f4a582", "--div-pos-2": "#b2182b", "--land": "#bdbab3" };
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || DEFAULTS[n];

const state = { k: 0, mode: "rate", playing: null };
let meta, trend, temps, N, T, nT, glob, cellRow, cellCol, gridIdx;
let canvas, ctx, off, offCtx, painted = false, mapW = 0, mapH = 0;
let transform = d3.zoomIdentity, gx, gy, path, borders = null, features = [];
let hover = -1, sel = -1, series = null;
let selCity = null, landShape = null;        // selCity: {name, lat, lon} when a city (not a bare cell) is selected
const extra = [];                            // a city found through the search box (any place name)
const cityObjs = CITIES.map(([name, lat, lon]) => ({ name, lat, lon }));
const nameCache = new Map();

const lonX = () => d3.scaleLinear([-180, 180], [0, mapW]);
const latY = () => d3.scaleLinear([-90, 90], [mapH, 0]);
const fmtDeg = (d, pos, neg) => { const a = +Math.abs(d).toFixed(1); return a === 0 ? "0°" : a + "°" + (d < 0 ? neg : pos); };

const zoom = d3.zoom().scaleExtent([1, MAX_ZOOM]).on("zoom", (e) => { transform = e.transform; draw(); });
const mapSel = d3.select("#land-map");
d3.select("#land-zoom-in").on("click", () => mapSel.transition().duration(200).call(zoom.scaleBy, 1.5));
d3.select("#land-zoom-out").on("click", () => mapSel.transition().duration(200).call(zoom.scaleBy, 1 / 1.5));
d3.select("#land-zoom-reset").on("click", resetZoom);
function resetZoom() { mapSel.transition().duration(300).call(zoom.transform, d3.zoomIdentity); }

Promise.all([
  fetch(DATA + "land_meta.json").then((r) => r.json()),
  fetch(DATA + "land_trend.bin").then((r) => r.arrayBuffer()),
  fetch(DATA + "land_temp.bin").then((r) => r.arrayBuffer()),
  // Country outlines + names; the map still works (without names) if this fails to load.
  fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json").then((r) => r.json()).catch(() => null),
]).then(([m, tb, pb, world]) => {
  meta = m; trend = new Int16Array(tb); temps = new Int16Array(pb);
  N = meta.lat.length; T = meta.years.length; nT = meta.trend_years.length;
  if (world && window.topojson) {
    features = topojson.feature(world, world.objects.countries).features;
    borders = topojson.mesh(world, world.objects.countries);
    // Merged land outline: cells are clipped to it, and hover/click ignores points outside it.
    landShape = world.objects.land ? topojson.feature(world, world.objects.land)
                                   : topojson.merge(world, world.objects.countries.geometries);
  }
  init();
}).catch((err) => {
  $("land-note").textContent = "Could not load land data (expected in ../data/). Run export_land_trend.py and open this page through a local server (python3 -m http.server).";
  console.error(err);
});

function init() {
  cellCol = Int16Array.from(meta.lon, (lo) => Math.floor(lo + 180));
  cellRow = Int16Array.from(meta.lat, (la) => Math.floor(90 - la));
  gridIdx = new Int32Array(NX * NY).fill(-1);
  for (let i = 0; i < N; i++) gridIdx[cellRow[i] * NX + cellCol[i]] = i;

  // Area-weighted global land mean for every year (the grey reference line).
  const w = Float64Array.from(meta.lat, (la) => Math.cos((la * Math.PI) / 180)), sw = d3.sum(w);
  glob = Array.from({ length: T }, (_, t) => {
    let s = 0; for (let i = 0; i < N; i++) s += w[i] * temps[t * N + i];
    return s / sw / meta.temp_scale;
  });

  const slider = $("land-year");
  slider.min = meta.trend_years[0]; slider.max = meta.trend_years[nT - 1]; slider.value = slider.max;
  state.k = nT - 1;
  slider.addEventListener("input", () => { stop(); setYear(+slider.value); });
  document.querySelectorAll('input[name="land-mode"]').forEach((r) =>
    r.addEventListener("change", () => { state.mode = r.value; render(); }));
  $("land-play").addEventListener("click", togglePlay);
  $("land-clear").addEventListener("click", () => select(-1));

  const list = $("land-cities");
  CITIES.forEach((c) => list.appendChild(new Option(c[0])));
  // Search: press Enter or click Search. A name from the list is used directly; any other
  // place name is looked up on OpenStreetMap (Nominatim) to get its coordinates.
  const findCity = async () => {
    const q = $("land-city").value.trim(), status = $("land-find-status");
    if (!q) return;
    const known = cityObjs.find((c) => c.name.toLowerCase() === q.toLowerCase());
    if (known) { status.textContent = ""; return selectCity(known); }
    status.textContent = "Searching…";
    try {
      const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=en&q=" + encodeURIComponent(q));
      if (!r.ok) throw new Error("HTTP " + r.status);
      const hit = (await r.json())[0];
      if (!hit) { status.textContent = `No place found for "${q}".`; return; }
      const parts = hit.display_name.split(",").map((s) => s.trim());
      const name = parts[0] + (parts.length > 1 ? ", " + parts[parts.length - 1] : "");
      status.textContent = `Found ${name}`;
      selectCity({ name, lat: +hit.lat, lon: +hit.lon }, true);
    } catch (err) {
      status.textContent = `Lookup failed (${err.message}). Check your connection or ad blocker.`;
      console.error(err);
    }
  };
  $("land-find-btn").addEventListener("click", findCity);
  $("land-city").addEventListener("keydown", (e) => { if (e.key === "Enter") findCity(); });
  $("land-city").addEventListener("input", () => {     // picking a suggestion from the list selects it right away
    const known = cityObjs.find((c) => c.name.toLowerCase() === $("land-city").value.trim().toLowerCase());
    if (known) { $("land-find-status").textContent = ""; selectCity(known); }
  });

  off = document.createElement("canvas"); off.width = NX; off.height = NY;   // 1 px per cell
  offCtx = off.getContext("2d");

  canvas = $("land-map"); ctx = canvas.getContext("2d");
  const wrap = canvas.parentElement, axes = $("land-axes");
  wrap.style.position = "relative";
  Object.assign(canvas.style, { position: "absolute", left: M.left + "px", top: "0", touchAction: "none", cursor: "grab" });
  Object.assign(axes.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none" });
  d3.select(canvas).call(zoom).on("dblclick.zoom", null).on("dblclick", resetZoom);

  setupPointer();
  new ResizeObserver(() => { layout(); buildSeries(); render(); }).observe(wrap);
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
}

// ---------- values and colour ----------
function value(k, i) {
  const rate = trend[k * N + i] / meta.trend_scale;                 // °C / decade
  return state.mode === "rate" ? rate : (rate / 10) * (meta.trend_years[k] - meta.years[0]);
}
function meanTrend(k) {                                              // area-weighted land mean
  let s = 0, sw = 0;
  for (let i = 0; i < N; i++) { const w = Math.cos((meta.lat[i] * Math.PI) / 180); s += w * value(k, i); sw += w; }
  return s / sw;
}
function colorScale() {
  const L = MODES[state.mode].limit;
  return d3.scaleLinear().domain([-L, -L / 2, 0, L / 2, L])
    .range(["--div-neg-2", "--div-neg-1", "--div-mid", "--div-pos-1", "--div-pos-2"].map(css))
    .interpolate(d3.interpolateLab).clamp(true);
}

// ---------- layout ----------
function layout() {
  const wrap = canvas.parentElement;
  mapW = wrap.clientWidth - M.left; mapH = Math.round(mapW / 2);
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = mapW + "px"; canvas.style.height = mapH + "px";
  canvas.width = Math.round(mapW * dpr); canvas.height = Math.round(mapH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  wrap.style.height = mapH + M.bottom + "px";
  path = d3.geoPath(d3.geoEquirectangular().scale(mapW / (2 * Math.PI)).translate([mapW / 2, mapH / 2]), ctx);

  const svg = d3.select("#land-axes"); svg.selectAll("*").remove();
  const g = svg.append("g").attr("transform", `translate(${M.left},0)`);
  gx = g.append("g").attr("class", "axis").attr("transform", `translate(0,${mapH})`);
  gy = g.append("g").attr("class", "axis");

  zoom.extent([[0, 0], [mapW, mapH]]).translateExtent([[0, 0], [mapW, mapH]]);
  transform = d3.zoomIdentity;
  d3.select(canvas).call(zoom.transform, d3.zoomIdentity);
  updateAxes();
}
function updateAxes() {
  if (!gx || !mapW) return;
  const zx = transform.rescaleX(lonX()), zy = transform.rescaleY(latY());
  gx.call(d3.axisBottom(zx).ticks(mapW < 500 ? 4 : 8).tickFormat((d) => fmtDeg(d, "E", "W")).tickSizeOuter(0));
  gy.call(d3.axisLeft(zy).ticks(5).tickFormat((d) => fmtDeg(d, "N", "S")).tickSizeOuter(0));
}

// ---------- render ----------
function paint(k, color) {
  const L = MODES[state.mode].limit, lut = new Uint8ClampedArray(LUT_SIZE * 3);
  for (let n = 0; n < LUT_SIZE; n++) {
    const c = d3.rgb(color(-L + (2 * L * n) / (LUT_SIZE - 1)));
    lut[3 * n] = c.r; lut[3 * n + 1] = c.g; lut[3 * n + 2] = c.b;
  }
  const img = offCtx.createImageData(NX, NY), px = img.data;
  for (let i = 0; i < N; i++) {
    const n = Math.max(0, Math.min(LUT_SIZE - 1, Math.round(((value(k, i) + L) / (2 * L)) * (LUT_SIZE - 1))));
    const p = 4 * (cellRow[i] * NX + cellCol[i]);
    px[p] = lut[3 * n]; px[p + 1] = lut[3 * n + 1]; px[p + 2] = lut[3 * n + 2]; px[p + 3] = 255;
  }
  offCtx.putImageData(img, 0, 0); painted = true;
}

function draw() {
  if (!mapW || !painted) return;
  const t = transform, cs = mapW / NX;
  ctx.save();
  ctx.fillStyle = css("--land") || "#ccd";                           // non-land background
  ctx.fillRect(0, 0, mapW, mapH);
  ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);
  ctx.imageSmoothingEnabled = false;                                // crisp cells
  ctx.save();
  if (landShape) { ctx.beginPath(); path(landShape); ctx.clip(); }  // cut cells off at the coastline
  ctx.drawImage(off, 0, 0, NX, NY, 0, 0, mapW + 0.6 / t.k, mapH + 0.6 / t.k);
  ctx.restore();
  if (borders) {
    ctx.beginPath(); path(borders);
    ctx.lineWidth = 0.6 / t.k; ctx.strokeStyle = "rgba(70,70,70,0.6)"; ctx.stroke();
  }
  if (hover >= 0) {
    ctx.lineWidth = 1.2 / t.k; ctx.strokeStyle = "#555";
    ctx.strokeRect(cellCol[hover] * cs, cellRow[hover] * cs, cs, cs);
  }
  ctx.restore();
  const xs = lonX(), ys = latY();                                   // city dots: constant size at any zoom
  for (const c of [...cityObjs, ...extra]) {
    const [px, py] = t.apply([xs(c.lon), ys(c.lat)]);
    if (px < 0 || px > mapW || py < 0 || py > mapH) continue;
    ctx.beginPath(); ctx.arc(px, py, 3, 0, 2 * Math.PI);
    ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = "#222"; ctx.stroke();
  }
  updateAxes(); renderMarker();
}

function render() {
  if (!mapW) return;
  const k = state.k, year = meta.trend_years[k], mode = MODES[state.mode], color = colorScale();
  paint(k, color); draw();
  $("land-year-label").textContent = year;
  $("land-subtitle").textContent =
    `Per-cell linear trend of annual-mean land air temperature, fitted over ${meta.years[0]}–${year} · area-weighted land mean ${mode.fmt(meanTrend(k))} ${mode.unit}`;
  const n = year - meta.years[0] + 1;
  $("land-note").textContent = n < NOISY_WINDOW
    ? `Only ${n} years in this fit — short-window trends are mostly year-to-year noise, so many cells hit the end of the color scale.` : "";
  renderLegend(color); updateSeries();
}

function renderLegend(color) {
  const L = MODES[state.mode].limit, svg = d3.select("#land-legend"), w = svg.node().clientWidth, barH = 12;
  svg.selectAll("*").remove();
  const grad = svg.append("defs").append("linearGradient").attr("id", "land-legend-grad");
  d3.range(0, 1.0001, 0.1).forEach((t) => grad.append("stop").attr("offset", t).attr("stop-color", color(-L + 2 * L * t)));
  svg.append("rect").attr("width", w).attr("height", barH).attr("rx", 3).attr("fill", "url(#land-legend-grad)");
  const x = d3.scaleLinear([-L, L], [0, w]), ticks = [-L, -L / 2, 0, L / 2, L], fmt = d3.format("+.2~f");
  svg.append("g").selectAll("text").data(ticks).join("text")
    .attr("x", (d) => x(d)).attr("y", barH + 14)
    .attr("text-anchor", (d, i) => (i === 0 ? "start" : i === 4 ? "end" : "middle"))
    .text((d, i) => (i === 0 ? "≤ " : i === 4 ? "≥ " : "") + (d === 0 ? "0" : fmt(d)));
  svg.append("text").attr("x", w / 2).attr("y", barH + 30).attr("text-anchor", "middle")
    .text(state.mode === "rate" ? "Land temperature trend (°C per decade)" : "Warming implied by trend over the window (°C)");
}

// ---------- play / year ----------
function setYear(y) {
  state.k = Math.max(0, Math.min(nT - 1, y - meta.trend_years[0]));
  $("land-year").value = meta.trend_years[state.k]; render();
}
function togglePlay() {
  if (state.playing) return stop();
  if (state.k === nT - 1) state.k = 0;
  $("land-play").textContent = "❚❚"; $("land-play").setAttribute("aria-label", "Pause");
  state.playing = d3.interval(() => {
    if (state.k >= nT - 1) return stop();
    setYear(meta.trend_years[state.k + 1]);
  }, 80);
}
function stop() {
  if (!state.playing) return;
  state.playing.stop(); state.playing = null;
  $("land-play").textContent = "▶"; $("land-play").setAttribute("aria-label", "Play");
}

// ---------- hover, click, place names ----------
function cellAt(e) {
  const r = canvas.getBoundingClientRect();
  const [bx, by] = transform.invert([e.clientX - r.left, e.clientY - r.top]);   // undo zoom/pan
  const lon = lonX().invert(bx), lat = latY().invert(by);
  if (landShape && !d3.geoContains(landShape, [lon, lat])) return -1;          // ocean: nothing to show
  const col = Math.floor(lon + 180), row = Math.floor(90 - lat);
  return col < 0 || col >= NX || row < 0 || row >= NY ? -1 : gridIdx[row * NX + col];
}

// City dot under the pointer (within 8 px), if any.
function cityAt(e) {
  const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, xs = lonX(), ys = latY();
  for (const c of [...extra, ...cityObjs]) {
    const [px, py] = transform.apply([xs(c.lon), ys(c.lat)]);
    if ((px - mx) ** 2 + (py - my) ** 2 < 64) return c;
  }
  return null;
}

// The 1° model cell containing a city (nearest land cell if that one is not land in the model).
function cellOf(c) {
  const row = Math.floor(90 - c.lat), col = Math.floor(c.lon + 180);
  const i = row >= 0 && row < NY && col >= 0 && col < NX ? gridIdx[row * NX + col] : -1;
  if (i >= 0) return i;
  let best = -1, bd = Infinity;
  for (let j = 0; j < N; j++) { const d = (meta.lat[j] - c.lat) ** 2 + (meta.lon[j] - c.lon) ** 2; if (d < bd) { bd = d; best = j; } }
  return best;
}

// "near <city>, <country>": country from the map polygons, city from the CITIES list.
function placeName(i) {
  if (nameCache.has(i)) return nameCache.get(i);
  const p = [meta.lon[i], meta.lat[i]];
  const country = features.find((f) => d3.geoContains(f, p));
  let city = null, best = 400;
  for (const [n, la, lo] of CITIES) { const d = d3.geoDistance(p, [lo, la]) * 6371; if (d < best) { best = d; city = n; } }
  const name = [city && "near " + city, country && country.properties.name].filter(Boolean).join(", ")
    || `${Math.abs(p[1])}°${p[1] < 0 ? "S" : "N"}, ${Math.abs(p[0])}°${p[0] < 0 ? "W" : "E"}`;
  nameCache.set(i, name); return name;
}

function setupPointer() {
  const tip = $("land-tooltip");
  canvas.addEventListener("pointermove", (e) => {
    const c = cityAt(e), i = c ? cellOf(c) : cellAt(e);
    canvas.style.cursor = c ? "pointer" : "grab";
    if (i !== hover) { hover = i; draw(); }
    if (i < 0) { tip.hidden = true; return; }
    const mode = MODES[state.mode], r = canvas.getBoundingClientRect();
    tip.innerHTML = `<strong>${c ? c.name : placeName(i)}</strong><br>` +
      `${mode.label} ${meta.years[0]}–${meta.trend_years[state.k]}: <strong>${mode.fmt(value(state.k, i))}</strong> ${mode.unit}`;
    tip.hidden = false;
    const wrapW = canvas.parentElement.clientWidth;
    tip.style.left = Math.min(e.clientX - r.left + M.left + 14, wrapW - tip.offsetWidth - 4) + "px";
    tip.style.top = Math.max(0, e.clientY - r.top - 54) + "px";
  });
  canvas.addEventListener("pointerleave", () => { hover = -1; tip.hidden = true; draw(); });
  canvas.addEventListener("click", (e) => {
    const c = cityAt(e);
    if (c) return selectCity(c);
    const i = cellAt(e);
    select(i < 0 || (i === sel && !selCity) ? -1 : i);   // ocean or same cell again -> back to global
  });
}

function selectCity(c, isNew) {
  if (isNew) { extra.length = 0; extra.push(c); }        // searched place gets its own dot
  select(cellOf(c), c); draw();
}

function select(i, city = null) {
  sel = i; selCity = city;
  $("land-clear").hidden = i < 0;
  $("land-series-title").textContent = i < 0 ? "Global land-mean temperature"
    : city ? `Land temperature in ${city.name}` : `Land temperature ${placeName(i)}`;
  buildSeries(); updateSeries(); renderMarker();
}

function renderMarker() {
  const svg = d3.select("#land-axes");
  svg.selectAll(".marker-g").remove();
  if (sel < 0 || !mapW) return;
  const lon = selCity ? selCity.lon : meta.lon[sel], lat = selCity ? selCity.lat : meta.lat[sel];
  const sx = transform.applyX(lonX()(lon)), sy = transform.applyY(latY()(lat));
  if (sx < 0 || sx > mapW || sy < 0 || sy > mapH) return;
  const g = svg.append("g").attr("class", "marker-g");
  g.append("circle").attr("class", "marker-halo").attr("cx", M.left + sx).attr("cy", sy).attr("r", 7);
  g.append("circle").attr("class", "marker").attr("cx", M.left + sx).attr("cy", sy).attr("r", 7);
}

// ---------- line chart: selected cell (or global land mean), with the fitted trend ----------
const anomalies = (vals) => {
  const a = BASELINE[0] - meta.years[0], b = BASELINE[1] - meta.years[0];
  const base = d3.mean(vals.slice(a, b + 1)); return vals.map((v) => v - base);
};
function fitLine(vals, a, b) {                          // least-squares line over years a..b
  const w = vals.slice(a - meta.years[0], b - meta.years[0] + 1), n = w.length, tbar = (n - 1) / 2;
  const slope = d3.sum(w, (v, t) => (t - tbar) * v) / ((n * (n * n - 1)) / 12), mid = d3.mean(w);
  return { x1: a, y1: mid - slope * tbar, x2: b, y2: mid + slope * tbar, rate: slope * 10 };
}
const cellValues = (i) => Array.from({ length: T }, (_, t) => temps[t * N + i] / meta.temp_scale);

function buildSeries() {
  if (!meta) return;
  const svg = d3.select("#land-series"); svg.selectAll("*").remove();
  const W = svg.node().clientWidth, H = svg.node().clientHeight;
  const iw = W - SM.left - SM.right, ih = H - SM.top - SM.bottom;
  const first = meta.years[0], last = meta.years[T - 1];
  const g0 = anomalies(glob), main = sel >= 0 ? anomalies(cellValues(sel)) : g0, ref = sel >= 0 ? g0 : null;
  const x = d3.scaleLinear([first, last], [0, iw]);
  const y = d3.scaleLinear(d3.extent([...main, ...(ref || []), 0]), [ih, 0]).nice();
  const g = svg.append("g").attr("transform", `translate(${SM.left},${SM.top})`);

  g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`)
    .call(d3.axisBottom(x).ticks(iw < 450 ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
  g.append("g").attr("class", "axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1~f")).tickSizeOuter(0));
  g.append("text").attr("class", "ylabel").attr("x", -SM.left).attr("y", -SM.top + 2).attr("dy", "0.7em")
    .text(`°C vs ${BASELINE[0]}–${BASELINE[1]}`);
  g.append("line").attr("class", "zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));

  const scrub = (e) => {                                  // click/drag the chart to move the map's end year
    stop();
    const yr = Math.max(meta.trend_years[0], Math.min(last, Math.round(x.invert(e.x))));
    if (yr !== meta.trend_years[state.k]) setYear(yr);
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
  const { x, y, now, dots, fit, fitRef, main, ref } = series;
  const a = meta.years[0], b = meta.trend_years[state.k];
  now.attr("x1", x(b)).attr("x2", x(b));
  dots.selectAll("circle").data(main.map((v, k) => [a + k, v]).filter(([yr]) => yr <= b)).join("circle")
    .attr("class", "dot").attr("r", 1.5).attr("cx", (d) => x(d[0])).attr("cy", (d) => y(d[1]));
  const f = fitLine(main, a, b);
  fit.attr("x1", x(f.x1)).attr("y1", y(f.y1)).attr("x2", x(f.x2)).attr("y2", y(f.y2));
  let sub = sel >= 0 ? `${selCity ? "1° model cell at " : ""}${fmtDeg(meta.lat[sel], "N", "S")}, ${fmtDeg(meta.lon[sel], "E", "W")} · ` : "";
  sub += `Trend ${a}–${b}: ${d3.format("+.3f")(f.rate)} °C/decade`;
  if (ref) {
    const r = fitLine(ref, a, b);
    fitRef.attr("x1", x(r.x1)).attr("y1", y(r.y1)).attr("x2", x(r.x2)).attr("y2", y(r.y2));
    sub += ` · global land mean (grey) ${d3.format("+.3f")(r.rate)} °C/decade`;
  }
  $("land-series-sub").textContent = sub;
}
})();