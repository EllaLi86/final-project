/*
 * Land + sea dashboard: a spinning globe, a Region A chart, and an A-vs-B comparison.
 *
 * Data (MIROC6 historical r5i1p1f1, 1850–2014), all already in data/:
 *   land_meta.json + land_trend.bin  globe land colors: per-cell trend over 1850..End year
 *   land_temp.bin                    yearly land air temperature for cities and land points
 *   sst_meta.json + sst_trend.bin    globe ocean colors: per-cell SST trend over 1850..End year
 *   sst_annual.bin                   yearly SST (2° cells) for ocean points and ocean regions
 *   world-atlas countries-110m (CDN) land shapes (land vs ocean, coastlines) and country names
 *
 * The globe is drawn as a raster: every frame, each screen pixel is projected back to a
 * longitude/latitude and looked up in a 0.5° color texture. The texture is rebuilt only
 * when the End year, the measure, or the layer checkboxes change.
 */

import { REGIONS } from "./regions.js";


// --------------------------------------------------
// Settings
// --------------------------------------------------

const DATA = "data/";
const FIRST = 1850, LAST = 2014;
const BASE = [1850, 1900];                 // anomalies are relative to this period
const COLOR_A = "#1e7a46", COLOR_B = "#1d4ed8", AFTER = "#b9c6cf", REF = "#c8321f";
const NAVY = "#14212b";

// Color-scale limits. Land-only and sea-only reuse the old maps' limits;
// with both layers on, one shared scale sits in between.
const LIMITS = {
  land: { rate: 0.3, total: 3 },
  sea: { rate: 0.1, total: 1 },
  both: { rate: 0.15, total: 1.5 }
};

const MEASURES = {
  rate: { unit: "°C/decade", fmt: d3.format("+.3f"), diff: d3.format(".3f") },
  total: { unit: "°C", fmt: d3.format("+.2f"), diff: d3.format(".2f") }
};

const TEX_W = 720, TEX_H = 360;            // 0.5° color texture
const SPIN = 0.006;                        // degrees per millisecond (one turn a minute)
const START_ROT = [117, -20];              // d3 rotate: centers the view on 117°W, 20°N
const MAX_ZOOM = 6;
const PLAIN_SEA = [207, 224, 234], PLAIN_LAND = [196, 204, 200];
const NOISY_WINDOW = 30;
const SST_SCALE = 500, FILL = -32768;      // sst_annual.bin: value / 500 = °C

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");


// --------------------------------------------------
// Named places
// --------------------------------------------------

// Cities: the same list the old land map used.
const CITIES = [["New York",40.71,-74.0],["Los Angeles",34.05,-118.24],["San Diego",32.72,-117.16],["Toronto",43.65,-79.38],
 ["Anchorage",61.22,-149.9],["Mexico City",19.43,-99.13],["Bogotá",4.71,-74.07],["Lima",-12.05,-77.04],["São Paulo",-23.55,-46.63],
 ["Buenos Aires",-34.6,-58.38],["London",51.51,-0.13],["Paris",48.86,2.35],["Madrid",40.42,-3.7],["Berlin",52.52,13.4],
 ["Moscow",55.76,37.62],["Istanbul",41.01,28.98],["Cairo",30.04,31.24],["Lagos",6.52,3.38],["Nairobi",-1.29,36.82],
 ["Johannesburg",-26.2,28.05],["Cape Town",-33.92,18.42],["Tehran",35.69,51.39],["Riyadh",24.71,46.68],["Karachi",24.86,67.01],
 ["Delhi",28.61,77.21],["Mumbai",19.08,72.88],["Dhaka",23.81,90.41],["Bangkok",13.76,100.5],["Jakarta",-6.2,106.85],
 ["Beijing",39.9,116.4],["Shanghai",31.23,121.47],["Seoul",37.57,126.98],["Tokyo",35.68,139.69],["Perth",-31.95,115.86],["Sydney",-33.87,151.21]];

// Ocean regions: lat/lon boxes, longitude 0–360 °E. Land cells inside a box are skipped.
const SEA_BOXES = [
  { name: "Niño 3.4", lat: [-5, 5], lon: [190, 240] },          // same box as py/export_nino34.py
  ...REGIONS.map(({ name, lat, lon }) => ({ name, lat, lon })), // js/regions.js
  { name: "Gulf of Mexico", lat: [18, 30], lon: [262, 279] }    // approximate box (not in the repo before)
];

const lon180 = lon => ((((lon + 180) % 360) + 360) % 360) - 180;

const PLACES = [
  ...CITIES.map(([name, lat, lon]) => ({ name, label: name, type: "land", kind: "city", lat, lon })),
  ...SEA_BOXES.map(b => ({
    name: b.name, label: b.name, type: "sea", kind: "region", box: b,
    lat: (b.lat[0] + b.lat[1]) / 2,
    lon: lon180((b.lon[0] + b.lon[1]) / 2)
  }))
];

const squash = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

function findPlace(q) {
  const k = squash(q);
  if (!k) return null;
  return PLACES.find(p => squash(p.name) === k)
    || PLACES.find(p => squash(p.name).startsWith(k))
    || PLACES.find(p => squash(p.name).includes(k))
    || null;
}

const fmtDeg = (d, pos, neg) => `${Math.abs(d).toFixed(0)}°${d < 0 ? neg : pos}`;
const coords = (lat, lon) => `${fmtDeg(lat, "N", "S")}, ${fmtDeg(lon180(lon), "E", "W")}`;


// --------------------------------------------------
// Small helpers
// --------------------------------------------------

const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const years = d3.range(FIRST, LAST + 1);

// Least-squares slope of values[0..n-1] (one per year), in °C per decade.
function slope(values, n) {
  if (n < 2) return NaN;
  const tbar = (n - 1) / 2;
  let num = 0, den = 0;
  for (let t = 0; t < n; t++) {
    num += (t - tbar) * values[t];
    den += (t - tbar) ** 2;
  }
  return (num / den) * 10;
}

// The selected measure for a series over 1850..end: °C/decade, or trend × years.
function measure(values, end) {
  const rate = slope(values, end - FIRST + 1);
  return state.mode === "rate" ? rate : (rate / 10) * (end - FIRST);
}

function anomalies(values) {
  const base = d3.mean(values.slice(BASE[0] - FIRST, BASE[1] - FIRST + 1));
  return values.map(v => v - base);
}


// --------------------------------------------------
// State
// --------------------------------------------------

const state = {
  year: LAST,
  mode: "rate",
  showSea: true,
  showLand: true,
  a: null,
  b: null,
  playing: null
};

let land, sea, landShape = null, countries = [];


// --------------------------------------------------
// Data
// --------------------------------------------------

async function loadData() {
  const bin = f => fetch(DATA + f).then(r => {
    if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
    return r.arrayBuffer();
  });
  const json = f => fetch(DATA + f).then(r => r.json());

  const [lm, ltrend, ltemp, sm, strend, sann, world] = await Promise.all([
    json("land_meta.json"), bin("land_trend.bin"), bin("land_temp.bin"),
    json("sst_meta.json"), bin("sst_trend.bin"), bin("sst_annual.bin"),
    // Land shapes and country names; the dashboard still works without them.
    fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json").then(r => r.json()).catch(() => null)
  ]);

  // Land: one entry per 1° land cell.
  const N = lm.lat.length;
  const gridIdx = new Int32Array(360 * 180).fill(-1);
  lm.lat.forEach((la, i) => {
    gridIdx[Math.floor(90 - la) * 360 + Math.floor(lm.lon[i] + 180)] = i;
  });
  land = {
    meta: lm, N, gridIdx,
    trend: new Int16Array(ltrend),
    temps: new Int16Array(ltemp),
    firstTrend: lm.trend_years[0]
  };

  // Sea: native ~1° grid for the trend map, 2° cells for yearly values.
  const nx = sm.x.length, ny = sm.y.length;
  const nxc = nx >> 1, nyc = ny >> 1;
  sea = {
    meta: sm, nx, ny, nxc, nyc,
    yEdges: edges(sm.y),
    trend: new Int16Array(strend),
    annual: new Int16Array(sann),
    lon2: Array.from({ length: nxc }, (_, I) => (sm.x[2 * I] + sm.x[2 * I + 1]) / 2),
    lat2: Array.from({ length: nyc }, (_, J) => (sm.y[2 * J] + sm.y[2 * J + 1]) / 2),
    firstTrend: sm.years[0]
  };

  if (world && window.topojson) {
    countries = topojson.feature(world, world.objects.countries).features;
    landShape = topojson.feature(world, world.objects.land);
  }
}

// Cell boundaries from (possibly uneven) cell centers.
function edges(c) {
  const e = [c[0] - (c[1] - c[0]) / 2];
  for (let i = 1; i < c.length; i++) e.push((c[i - 1] + c[i]) / 2);
  e.push(c.at(-1) + (c.at(-1) - c.at(-2)) / 2);
  return e;
}

// Is this point land? Uses the map's land shapes; falls back to the model's land cells.
function isLand(lon, lat) {
  if (landShape) return d3.geoContains(landShape, [lon, lat]);
  return landCellAt(lon, lat) >= 0;
}

function landCellAt(lon, lat) {
  const row = Math.floor(90 - lat), col = Math.floor(lon180(lon) + 180);
  if (row < 0 || row >= 180 || col < 0 || col >= 360) return -1;
  return land.gridIdx[row * 360 + col];
}

// The model land cell for a place (the nearest one if the place's own cell isn't land).
function nearestLandCell(lon, lat) {
  const i = landCellAt(lon, lat);
  if (i >= 0) return i;
  let best = -1, bd = Infinity;
  for (let j = 0; j < land.N; j++) {
    const d = d3.geoDistance([lon, lat], [land.meta.lon[j], land.meta.lat[j]]);
    if (d < bd) { bd = d; best = j; }
  }
  return best;
}

// The nearest 2° ocean cell that has SST data.
function nearestSeaCell(lon, lat) {
  const { nxc, nyc, lon2, lat2, annual } = sea;
  let best = -1, bd = Infinity;
  for (let J = 0; J < nyc; J++) {
    for (let I = 0; I < nxc; I++) {
      if (annual[J * nxc + I] === FILL) continue;
      const d = d3.geoDistance([lon, lat], [lon2[I], lat2[J]]);
      if (d < bd) { bd = d; best = J * nxc + I; }
    }
  }
  return best;
}

function landValues(i) {
  const { temps, N, meta } = land;
  return years.map((_, t) => temps[t * N + i] / meta.temp_scale);
}

function seaCellValues(c) {
  const { annual, nxc, nyc } = sea;
  return years.map((_, t) => annual[t * nxc * nyc + c] / SST_SCALE);
}

// Area-weighted mean SST of the ocean cells inside a box.
function seaBoxValues(box) {
  const { annual, nxc, nyc, lon2, lat2 } = sea;
  const cells = [];
  let wsum = 0;
  for (let J = 0; J < nyc; J++) {
    if (lat2[J] < box.lat[0] || lat2[J] > box.lat[1]) continue;
    const w = Math.cos((lat2[J] * Math.PI) / 180);
    for (let I = 0; I < nxc; I++) {
      if (lon2[I] < box.lon[0] || lon2[I] > box.lon[1]) continue;
      if (annual[J * nxc + I] === FILL) continue;
      cells.push([J * nxc + I, w]);
      wsum += w;
    }
  }
  return years.map((_, t) => {
    let s = 0;
    for (const [c, w] of cells) s += (annual[t * nxc * nyc + c] / SST_SCALE) * w;
    return s / wsum;
  });
}

// Attach yearly values to a place, using land temperature for land and SST for sea.
function withValues(p) {
  if (p.values) return p;
  if (p.type === "land") {
    p.values = landValues(p.cell ?? nearestLandCell(p.lon, p.lat));
  } else if (p.box) {
    p.values = seaBoxValues(p.box);
  } else {
    p.values = seaCellValues(nearestSeaCell(p.lon, p.lat));
  }
  p.anom = anomalies(p.values);
  return p;
}

// A clicked point on the globe becomes a land point or an ocean point.
function pointPlace(lon, lat) {
  const where = coords(lat, lon);
  if (isLand(lon, lat)) {
    const country = countries.find(f => d3.geoContains(f, [lon, lat]));
    const cell = nearestLandCell(lon, lat);
    return {
      name: where, label: where, type: "land", kind: "point", lat, lon, cell,
      detail: country ? country.properties.name : null
    };
  }
  return { name: where, label: where, type: "sea", kind: "point", lat, lon };
}

const shown = p => (p.type === "land" ? state.showLand : state.showSea);
const layerName = p => (p.type === "land" ? "Show land temperature" : "Show sea temperature");


// --------------------------------------------------
// Globe
// --------------------------------------------------

const globe = {
  canvas: null, ctx: null,
  raster: document.createElement("canvas"),
  size: 0, dpr: 1,
  rot: START_ROT.slice(), zoom: 1,
  userPaused: false, visible: false, dragging: false, anim: null,
  dirty: true, img: null, buf: null
};

// Packed RGBA texture (one Uint32 per 0.5° texel), plus which cell each texel reads.
let texColor, texMask, texLand, texSea;

const pack = (r, g, b) => (255 << 24) | (b << 16) | (g << 8) | r;   // little-endian RGBA

function setupTexture() {
  const n = TEX_W * TEX_H;
  texColor = new Uint32Array(n);
  texMask = new Uint8Array(n);
  texLand = new Int32Array(n).fill(-1);
  texSea = new Int32Array(n).fill(-1);

  // Rasterize the land shapes once to decide land vs ocean per texel.
  let mask = null;
  if (landShape) {
    const c = document.createElement("canvas");
    c.width = TEX_W; c.height = TEX_H;
    const g = c.getContext("2d", { willReadFrequently: true });
    const proj = d3.geoEquirectangular().scale(TEX_W / (2 * Math.PI)).translate([TEX_W / 2, TEX_H / 2]);
    g.beginPath();
    d3.geoPath(proj, g)(landShape);
    g.fill();
    mask = g.getImageData(0, 0, TEX_W, TEX_H).data;
  }

  const { nx, ny, yEdges, trend, meta } = sea;
  const lastK = meta.years.length - 1;
  for (let ty = 0; ty < TEX_H; ty++) {
    const lat = 90 - ((ty + 0.5) * 180) / TEX_H;
    const j = d3.bisectRight(yEdges, lat) - 1;
    for (let tx = 0; tx < TEX_W; tx++) {
      const t = ty * TEX_W + tx;
      const lon = -180 + ((tx + 0.5) * 360) / TEX_W;
      const onLand = mask ? mask[4 * t + 3] > 127 : landCellAt(lon, lat) >= 0;
      texMask[t] = onLand ? 1 : 0;
      if (onLand) {
        texLand[t] = landCellAt(lon, lat);
      } else if (j >= 0 && j < ny) {
        const i = Math.floor((lon + 360) % 360);
        if (trend[(lastK * ny + j) * nx + i] !== meta.fill) texSea[t] = j * nx + i;
      }
    }
  }
}

function limits() {
  const key = state.showLand && state.showSea ? "both" : state.showLand ? "land" : "sea";
  return LIMITS[key][state.mode];
}

function colorScale() {
  const L = limits();
  return d3.scaleLinear()
    .domain([-L, -L / 2, 0, L / 2, L])
    .range(["--div-neg-2", "--div-neg-1", "--div-mid", "--div-pos-1", "--div-pos-2"].map(css))
    .interpolate(d3.interpolateLab)
    .clamp(true);
}

// Recolor the texture for the current End year, measure, and layers.
function buildTexture() {
  const L = limits(), color = colorScale(), LUT = 256;
  const lut = new Uint32Array(LUT);
  for (let n = 0; n < LUT; n++) {
    const c = d3.rgb(color(-L + (2 * L * n) / (LUT - 1)));
    lut[n] = pack(c.r, c.g, c.b);
  }
  const lutAt = v => lut[clamp(Math.round(((v + L) / (2 * L)) * (LUT - 1)), 0, LUT - 1)];
  const plainSea = pack(...PLAIN_SEA), plainLand = pack(...PLAIN_LAND);

  const span = state.year - FIRST;
  const toMeasure = rate => (state.mode === "rate" ? rate : (rate / 10) * span);
  const kl = state.year - land.firstTrend, ks = state.year - sea.firstTrend;
  const landOn = state.showLand && kl >= 0, seaOn = state.showSea && ks >= 0;
  const { trend: lt, N, meta: lm } = land;
  const { trend: st, nx, ny, meta: sm } = sea;
  const lOff = kl * N, sOff = ks * ny * nx;

  for (let t = 0; t < texColor.length; t++) {
    if (texMask[t]) {
      const i = texLand[t];
      texColor[t] = landOn && i >= 0 ? lutAt(toMeasure(lt[lOff + i] / lm.trend_scale)) : plainLand;
    } else {
      const c = texSea[t];
      texColor[t] = seaOn && c >= 0 ? lutAt(toMeasure(st[sOff + c] / sm.scale)) : plainSea;
    }
  }
  globe.dirty = true;
}

function projection() {
  const r = (globe.size / 2) * 0.94 * globe.zoom;
  return d3.geoOrthographic()
    .scale(r)
    .translate([globe.size / 2, globe.size / 2])
    .rotate(globe.rot)
    .clipAngle(90);
}

// The globe is a square: as big as the card allows, minus the legend under it and a
// gutter on each side for the zoom buttons. Stacked (narrow) layout: at most 70vw.
const GLOBE_GUTTER = 46;                   // px each side, clears the 36px buttons
const stacked = matchMedia("(max-width: 899px)");

function globeSize() {
  const card = $("dash-globe-card"), cs = getComputedStyle(card);
  const px = v => parseFloat(v) || 0;
  const w = card.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight) - 2 * GLOBE_GUTTER;
  if (stacked.matches) return Math.min(w, 0.7 * innerWidth);
  const stage = card.querySelector(".dash-globe-stage");
  const below = [...stage.children].filter(el => !el.classList.contains("dash-globe-box"))
    .reduce((sum, el) => sum + el.getBoundingClientRect().height + px(getComputedStyle(el).marginTop), 0);
  const h = card.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom) - below;
  return Math.min(w, h);
}

function resizeGlobe() {
  const size = Math.max(120, Math.floor(globeSize()));
  if (!size || size === globe.size) return;
  globe.size = size;
  const box = globe.canvas.parentElement;
  box.style.width = box.style.height = size + "px";
  $("dash-legend").style.width = Math.max(size, 240) + "px";
  globe.canvas.style.width = size + "px";
  globe.dpr = devicePixelRatio || 1;
  globe.canvas.width = Math.round(size * globe.dpr);
  globe.canvas.height = Math.round(size * globe.dpr);
  globe.canvas.style.height = size + "px";
  globe.raster.width = size;
  globe.raster.height = size;
  globe.img = globe.raster.getContext("2d").createImageData(size, size);
  globe.buf = new Uint32Array(globe.img.data.buffer);
  globe.dirty = true;
}

function drawGlobe() {
  const { size, buf, img, dpr, ctx } = globe;
  if (!size || !texColor) return;

  // Raster: every pixel inside the disk, projected back to lon/lat (inverse orthographic).
  const r = (size / 2) * 0.94 * globe.zoom, cx = size / 2, cy = size / 2;
  const lon0 = -globe.rot[0], lat0 = (-globe.rot[1] * Math.PI) / 180;
  const sin0 = Math.sin(lat0), cos0 = Math.cos(lat0);
  const toDeg = 180 / Math.PI;
  buf.fill(0);
  for (let py = 0; py < size; py++) {
    const y = (cy - py - 0.5) / r;
    if (y > 1 || y < -1) continue;
    const row = py * size;
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5 - cx) / r;
      const rho2 = x * x + y * y;
      if (rho2 > 1) continue;
      const cosc = Math.sqrt(1 - rho2);
      const lat = Math.asin(clamp(cosc * sin0 + y * cos0, -1, 1)) * toDeg;
      let lon = lon0 + Math.atan2(x, cosc * cos0 - y * sin0) * toDeg;
      lon = ((lon + 180) % 360 + 360) % 360;
      const tx = Math.min(TEX_W - 1, (lon * TEX_W / 360) | 0);
      const ty = Math.min(TEX_H - 1, ((90 - lat) * TEX_H / 180) | 0);
      buf[row + px] = texColor[ty * TEX_W + tx];
    }
  }
  globe.raster.getContext("2d").putImageData(img, 0, 0);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(globe.raster, 0, 0, size, size);

  // Vectors on top: graticule, coastlines, region boxes, A/B markers.
  const proj = projection(), path = d3.geoPath(proj, ctx);
  ctx.beginPath(); path(d3.geoGraticule10());
  ctx.lineWidth = 0.5; ctx.strokeStyle = "rgba(20,33,43,0.12)"; ctx.stroke();
  if (landShape) {
    ctx.beginPath(); path(landShape);
    ctx.lineWidth = 0.7; ctx.strokeStyle = "rgba(20,33,43,0.55)"; ctx.stroke();
  }
  ctx.beginPath(); path({ type: "Sphere" });
  ctx.lineWidth = 1; ctx.strokeStyle = "rgba(20,33,43,0.45)"; ctx.stroke();

  [[state.b, COLOR_B], [state.a, COLOR_A]].forEach(([p, col]) => {
    if (!p) return;
    if (p.box) {
      ctx.beginPath(); path(boxPolygon(p.box));
      ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
    }
    const center = [-globe.rot[0], -globe.rot[1]];
    if (d3.geoDistance(center, [p.lon, p.lat]) > Math.PI / 2 - 0.02) return;   // far side
    const [mx, my] = proj([p.lon, p.lat]);
    ctx.beginPath(); ctx.arc(mx, my, 6, 0, 2 * Math.PI);
    ctx.fillStyle = col; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = "#fff"; ctx.stroke();
    ctx.font = `600 13px ${css("--font-display") || "system-ui"}`;
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 4; ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.strokeText(p.label, mx + 10, my);
    ctx.fillStyle = NAVY; ctx.fillText(p.label, mx + 10, my);
  });
}

// A lat/lon box as a polygon that follows the parallels (densified edges).
function boxPolygon(b) {
  const [la0, la1] = b.lat;
  const span = b.lon[1] - b.lon[0];
  if (span >= 360) {                        // a full ring (Southern Ocean): just the two parallels
    return { type: "MultiLineString", coordinates: [la0, la1].map(la => d3.range(-180, 181, 5).map(lo => [lo, la])) };
  }
  const steps = Math.max(2, Math.ceil(span / 5));
  const lons = d3.range(steps + 1).map(s => lon180(b.lon[0] + (span * s) / steps));
  const ring = [
    ...lons.map(lo => [lo, la0]),
    ...lons.slice().reverse().map(lo => [lo, la1]),
    [lons[0], la0]
  ];
  return { type: "LineString", coordinates: ring };
}

const spinning = () =>
  !globe.userPaused && globe.visible && !globe.dragging && !globe.anim && !reducedMotion.matches;

let lastT = 0;
function tick(t) {
  const dt = Math.min(50, t - (lastT || t));
  lastT = t;
  if (globe.anim) {
    const { from, to, start, dur } = globe.anim;
    const e = d3.easeCubicInOut(clamp((t - start) / dur, 0, 1));
    globe.rot = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e];
    if (e >= 1) globe.anim = null;
    globe.dirty = true;
  } else if (spinning()) {
    globe.rot[0] += dt * SPIN;
    globe.dirty = true;
  }
  if (globe.dirty && globe.visible) {
    globe.dirty = false;
    drawGlobe();
  }
  requestAnimationFrame(tick);
}

function rotateTo(lon, lat) {
  let target = -lon;
  target += Math.round((globe.rot[0] - target) / 360) * 360;   // shortest way around
  const to = [target, clamp(-lat, -80, 80)];
  if (reducedMotion.matches) {
    globe.rot = to;
    globe.dirty = true;
    return;
  }
  globe.anim = { from: globe.rot.slice(), to, start: performance.now(), dur: 800 };
}

function setUserPaused(paused) {
  globe.userPaused = paused;
  const btn = $("dash-spin");
  const label = paused || reducedMotion.matches ? "Resume spinning" : "Pause spinning";
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.querySelector(".ic-pause").toggleAttribute("hidden", label !== "Pause spinning");   // SVG: set the attribute
  btn.querySelector(".ic-play").toggleAttribute("hidden", label === "Pause spinning");
}

function setupGlobe() {
  globe.canvas = $("dash-globe");
  globe.ctx = globe.canvas.getContext("2d");
  const sel = d3.select(globe.canvas);

  // Drag rotates; a press without movement is a click that picks Region A.
  let moved = 0;
  sel.call(d3.drag()
    .on("start", () => { moved = 0; globe.dragging = true; globe.anim = null; })
    .on("drag", e => {
      moved += Math.abs(e.dx) + Math.abs(e.dy);
      const k = 90 / ((globe.size / 2) * 0.94 * globe.zoom);
      globe.rot = [globe.rot[0] + e.dx * k, clamp(globe.rot[1] - e.dy * k, -90, 90)];
      globe.dirty = true;
    })
    .on("end", e => {
      globe.dragging = false;
      if (moved < 4) clickGlobe(e.x, e.y);
      else setUserPaused(true);
    }));

  // Arrow keys rotate when the globe has keyboard focus.
  globe.canvas.addEventListener("keydown", e => {
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
    if (!step) return;
    e.preventDefault();
    setUserPaused(true);
    globe.rot = [globe.rot[0] + step[0], clamp(globe.rot[1] + step[1], -90, 90)];
    globe.dirty = true;
  });

  const zoomBy = f => { globe.zoom = clamp(globe.zoom * f, 1, MAX_ZOOM); globe.dirty = true; };
  $("dash-zoom-in").addEventListener("click", () => zoomBy(1.5));
  $("dash-zoom-out").addEventListener("click", () => zoomBy(1 / 1.5));
  $("dash-reset").addEventListener("click", () => {
    globe.zoom = 1;
    globe.anim = null;
    globe.rot = START_ROT.slice();
    globe.dirty = true;
  });
  $("dash-spin").addEventListener("click", () => {
    if (reducedMotion.matches) return;
    setUserPaused(!globe.userPaused);
  });
  setUserPaused(reducedMotion.matches);
  reducedMotion.addEventListener("change", () => setUserPaused(globe.userPaused));

  // Only spin and redraw while the globe is on screen.
  new IntersectionObserver(([e]) => {
    globe.visible = e.isIntersecting;
    if (globe.visible) globe.dirty = true;
  }).observe(globe.canvas);

  new ResizeObserver(() => resizeGlobe()).observe($("dash-globe-card"));
  stacked.addEventListener("change", () => resizeGlobe());
  document.fonts?.ready.then(() => { resizeGlobe(); renderLegend(); renderCharts(); });
  new ResizeObserver(() => renderLegend()).observe($("dash-legend"));
  const chartObserver = new ResizeObserver(() => renderCharts());
  for (const id of ["dash-a-chart", "dash-cmp-chart"]) chartObserver.observe(document.getElementById(id));
  resizeGlobe();
  requestAnimationFrame(tick);
}

function clickGlobe(x, y) {
  const r = (globe.size / 2) * 0.94 * globe.zoom;
  if ((x - globe.size / 2) ** 2 + (y - globe.size / 2) ** 2 > r * r) return;   // off the globe
  const p = projection().invert([x, y]);
  if (!p) return;
  setUserPaused(true);
  setRegion("a", pointPlace(p[0], p[1]));
  $("dash-a-msg").textContent = "";
}


// --------------------------------------------------
// Legend and notes under the globe
// --------------------------------------------------

function renderLegend() {
  const svg = d3.select("#dash-legend");
  svg.selectAll("*").remove();
  const w = svg.node().clientWidth, barH = 8, L = limits(), color = colorScale();
  if (!w) return;
  const id = "dash-legend-grad";
  const grad = svg.append("defs").append("linearGradient").attr("id", id);
  d3.range(0, 1.0001, 0.1).forEach(t =>
    grad.append("stop").attr("offset", t).attr("stop-color", color(-L + 2 * L * t)));
  svg.append("rect").attr("width", w).attr("height", barH).attr("rx", 3).attr("fill", `url(#${id})`);
  const x = d3.scaleLinear([-L, L], [0, w]), ticks = [-L, -L / 2, 0, L / 2, L], fmt = d3.format("+.2~f");
  svg.append("g").selectAll("text").data(ticks).join("text")
    .attr("x", d => x(d)).attr("y", barH + 13)
    .attr("text-anchor", (d, i) => (i === 0 ? "start" : i === 4 ? "end" : "middle"))
    .text((d, i) => (i === 0 ? "≤ " : i === 4 ? "≥ " : "") + (d === 0 ? "0" : fmt(d)));
  svg.append("text").attr("class", "dash-legend-title").attr("x", 0).attr("y", barH + 28)
    .text(state.mode === "rate"
      ? `Warming trend, ${FIRST}–${state.year} (°C per decade)`
      : `Total change implied by the trend, ${FIRST}–${state.year} (°C)`);

  const notes = [];
  if (!state.showLand && !state.showSea) notes.push("Both layers are off, so the globe is plain.");
  if (state.showLand && state.year < land.firstTrend) notes.push(`Land colors start at ${land.firstTrend}: a trend needs at least 10 years.`);
  if (state.showSea && state.year < sea.firstTrend) notes.push(`Sea colors start at ${sea.firstTrend}.`);
  const n = state.year - FIRST + 1;
  if (n >= 2 && n < NOISY_WINDOW) notes.push(`Only ${n} years in this fit, so most of the color is year-to-year noise.`);
  $("dash-globe-note").textContent = notes.join(" ");
  $("dash-globe-note").title = notes.join(" ");          // the line is cut with "…" when long
}


// --------------------------------------------------
// Charts
// --------------------------------------------------

const CM = { top: 22, right: 16, bottom: 22, left: 44 };
const YEAR_ROOM = 14;   // extra bottom room for the "Year" title (skipped on very short charts)
const X_TICKS = [1860, 1900, 1940, 1980, 2014];

function chartFrame(svgId, series) {
  const svg = d3.select(svgId);
  svg.selectAll("*").remove();
  const W = svg.node().clientWidth, H = Math.max(svg.node().clientHeight, CM.top + CM.bottom + 20);
  const showYear = H >= 110, bottom = CM.bottom + (showYear ? YEAR_ROOM : 0);
  const iw = W - CM.left - CM.right, ih = H - CM.top - bottom;
  const x = d3.scaleLinear([FIRST, LAST], [0, iw]);
  const y = d3.scaleLinear(d3.extent([...series.flat(), 0]), [ih, 0]).nice();
  const g = svg.append("g").attr("transform", `translate(${CM.left},${CM.top})`);
  g.append("g").attr("class", "axis").attr("transform", `translate(0,${ih})`)
    .call(d3.axisBottom(x).tickValues(X_TICKS).tickFormat(d3.format("d")).tickSizeOuter(0));
  g.append("g").attr("class", "axis")
    .call(d3.axisLeft(y).ticks(3).tickFormat(d => (d === 0 ? "0" : d3.format("+.1~f")(d))).tickSizeOuter(0));
  if (showYear) g.append("text").attr("class", "dash-ylabel dash-xlabel").attr("x", iw / 2).attr("y", ih + bottom - 4)
    .attr("text-anchor", "middle").text("Year");
  return { svg, g, x, y, iw, ih };
}

// Colored up to the End year, light gray after it.
function splitLine(g, x, y, values, color, cls) {
  const pts = values.map((v, k) => [x(FIRST + k), y(v)]);
  const k = state.year - FIRST;
  g.append("path").attr("class", `dash-line ${cls}`).attr("stroke", AFTER)
    .attr("d", d3.line()(pts.slice(k)));
  g.append("path").attr("class", `dash-line ${cls}`).attr("stroke", color)
    .attr("d", d3.line()(pts.slice(0, k + 1)));
}

function endMarker(g, x, ih) {
  const xe = x(state.year);
  g.append("line").attr("class", "dash-now").attr("x1", xe).attr("x2", xe).attr("y1", -6).attr("y2", ih);
  g.append("text").attr("class", "dash-now-label").attr("x", xe).attr("y", -10)
    .attr("text-anchor", xe > x.range()[1] - 30 ? "end" : "middle").text(state.year);
}

function renderAChart() {
  const a = state.a;
  const isLandA = a.type === "land";
  const what = isLandA ? "Land temperature" : "Sea surface temperature";
  const prep = a.kind === "point" ? "at" : "in";
  $("dash-a-title").textContent = `${what} ${prep} ${a.name}${a.detail ? ` (${a.detail})` : ""}`;
  $("dash-a-legend-label").textContent = isLandA ? "Land temperature" : "Sea surface temperature";

  const visible = shown(a);
  $("dash-a-hidden").hidden = visible;
  $("dash-a-hidden").textContent = visible ? "" : `Turn on "${layerName(a)}" to see this line.`;
  $("dash-a-chart").style.visibility = visible ? "" : "hidden";
  $("dash-a-legend").hidden = !visible;
  if (!visible) return;

  const { g, x, y, iw, ih } = chartFrame("#dash-a-chart", [a.anom]);
  g.append("line").attr("class", "dash-ref").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));
  endMarker(g, x, ih);
  splitLine(g, x, y, a.anom, COLOR_A, "is-a");
  g.append("text").attr("class", "dash-ylabel").attr("x", -CM.left).attr("y", -CM.top + 4).attr("dy", "0.7em")
    .text("Temperature vs 1850–1900 (°C)");
}

function renderCompare() {
  const { a, b } = state;
  $("dash-cmp-a").textContent = a.label;
  $("dash-cmp-a").style.color = COLOR_A;
  $("dash-cmp-b-sr").textContent = b.label;

  const hidden = [a, b].filter(p => !shown(p));
  const msg = [...new Set(hidden.map(layerName))].map(n => `Turn on "${n}" to see ${hidden.filter(p => layerName(p) === n).map(p => p.label).join(" and ")}.`);
  $("dash-cmp-hidden").textContent = msg.join(" ");
  $("dash-cmp-hidden").hidden = !msg.length;

  const lines = [[a, COLOR_A, "is-a"], [b, COLOR_B, "is-b"]].filter(([p]) => shown(p));
  const { g, x, y, iw, ih } = chartFrame("#dash-cmp-chart", lines.length ? lines.map(([p]) => p.anom) : [[0]]);
  g.append("line").attr("class", "dash-zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));
  endMarker(g, x, ih);
  lines.forEach(([p, col, cls]) => splitLine(g, x, y, p.anom, col, cls));
  g.append("text").attr("class", "dash-ylabel").attr("x", -CM.left).attr("y", -CM.top + 4).attr("dy", "0.7em")
    .text("Temperature vs 1850–1900 (°C)");

  $("dash-key-a").textContent = a.label;
  $("dash-key-b").textContent = b.label;
  $("dash-key-a").parentElement.hidden = !shown(a);
  $("dash-key-b").parentElement.hidden = !shown(b);

  renderCards();
}

function renderCards() {
  const { a, b, year } = state;
  const m = MEASURES[state.mode];
  const period = `${FIRST}–${year}`;
  const va = measure(a.values, year), vb = measure(b.values, year);

  // Value chips in the comparison legend, e.g. "━ San Diego +0.012 °C/dec"
  const shortUnit = state.mode === "rate" ? "°C/dec" : "°C";
  [["a", a, va], ["b", b, vb]].forEach(([k, p, v]) => {
    const ok = shown(p) && Number.isFinite(v);
    $(`dash-card-${k}-value`).textContent = ok ? m.fmt(v) : "–";
    $(`dash-card-${k}-unit`).textContent = ok ? shortUnit : "";
    $(`dash-card-${k}-value`).parentElement.title = !shown(p) ? "Layer turned off"
      : `${p.label}: ${ok ? `${m.fmt(v)} ${m.unit}` : "–"} (${state.mode === "rate" ? "trend" : "trend × years"}, ${period})`;
  });

  const out = $("dash-sentence");
  if (!shown(a) || !shown(b)) {
    out.textContent = out.title = "Turn on both layers to compare these two regions.";
    return;
  }
  if (!Number.isFinite(va) || !Number.isFinite(vb)) {
    out.textContent = out.title = "Move the End year past 1850 to compare.";
    return;
  }
  const [hi, lo, cHi, cLo] = va >= vb ? [a, b, COLOR_A, COLOR_B] : [b, a, COLOR_B, COLOR_A];
  const diff = Math.abs(va - vb);
  const amount = state.mode === "rate" ? `${m.diff(diff)} °C per decade` : `${m.diff(diff)} °C`;
  const when = `between ${FIRST} and ${year}`;
  out.replaceChildren();
  const name = (p, c) => Object.assign(document.createElement("strong"), { textContent: p.label, style: `color:${c}` });
  out.append(name(hi, cHi), ` warmed ${amount} more than `, name(lo, cLo), ` ${when}.`);
  out.title = out.textContent;                            // one line, cut with "…" if it overflows
}

function renderCharts() {
  if (!state.a || !state.b) return;
  renderAChart();
  renderCompare();
}


// --------------------------------------------------
// Controls
// --------------------------------------------------

function render({ texture = true } = {}) {
  $("dash-year-label").textContent = state.year;
  $("dash-year").value = state.year;
  if (texture) buildTexture();
  renderLegend();
  renderCharts();
  updateGlobeLabel();
}

function updateGlobeLabel() {
  globe.canvas.setAttribute("aria-label",
    `Globe colored by ${state.mode === "rate" ? "warming trend" : "total change"}, ${FIRST}–${state.year}. ` +
    `Region A: ${state.a.label}. Region B: ${state.b.label}. Drag or use arrow keys to rotate; click to pick Region A.`);
}

function setRegion(which, place) {
  state[which] = withValues(place);
  globe.dirty = true;
  renderCharts();
  updateGlobeLabel();
}

function setYear(y) {
  state.year = clamp(y, FIRST, LAST);
  render();
}

function togglePlay() {
  if (state.playing) return stopPlay();
  if (state.year >= LAST) state.year = FIRST;
  $("dash-sentence").setAttribute("aria-live", "off");      // don't read out every frame
  setPlayButton(true);
  render();
  state.playing = d3.interval(() => {
    if (state.year >= LAST) return stopPlay();
    setYear(state.year + 1);
  }, 80);
}

function stopPlay() {
  if (!state.playing) return;
  state.playing.stop();
  state.playing = null;
  setPlayButton(false);
  $("dash-sentence").setAttribute("aria-live", "polite");
  renderCards();                                           // announce the final sentence once
}

function setPlayButton(playing) {
  const btn = $("dash-play");
  btn.setAttribute("aria-label", playing ? "Pause animation" : "Play years 1850 to 2014");
  btn.querySelector(".ic-play").toggleAttribute("hidden", playing);
  btn.querySelector(".ic-pause").toggleAttribute("hidden", !playing);
}

// Worldwide search: local presets first, then explicit Nominatim requests.
const geocodeCache = new Map();
let nextGeocode = 0;
async function geocode(q, current) {
  const key = q.toLowerCase();
  if (geocodeCache.has(key)) return geocodeCache.get(key);
  const now = Date.now(), slot = Math.max(now, nextGeocode);
  nextGeocode = slot + 1100;
  await new Promise(resolve => setTimeout(resolve, slot - now));
  if (!current()) return [];
  if (geocodeCache.has(key)) return geocodeCache.get(key);
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({q, format: "jsonv2", limit: "5", "accept-language": "en"});
  const response = await fetch(url, {referrerPolicy: "strict-origin-when-cross-origin"});
  if (!response.ok) throw new Error("Location service unavailable");
  const rows = (await response.json()).filter(p => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)));
  geocodeCache.set(key, rows);
  return rows;
}

function setupSearch(formId, inputId, msgId, which) {
  const form = $(formId), input = $(inputId), msg = $(msgId);
  const choices = document.createElement("select");
  choices.hidden = true;
  choices.setAttribute("aria-label", "Choose matching location");
  choices.style.cssText = "width:100%;max-width:100%;min-width:0;margin-top:.4rem;font:inherit;color:inherit;background:var(--bg);";
  msg.after(choices);
  let version = 0, matches = [];
  function apply(hit, external = false) {
    choices.hidden = true;
    input.value = hit.name;
    if (hit.type === "land" && !state.showLand) {
      state.showLand = true; $("dash-show-land").checked = true;
    }
    if (hit.type === "sea" && !state.showSea) {
      state.showSea = true; $("dash-show-sea").checked = true;
    }
    setRegion(which, {...hit});
    rotateTo(hit.lon, hit.lat);
    setUserPaused(true);
    render();
    msg.textContent = external ? `Found ${hit.lat.toFixed(2)}°, ${hit.lon.toFixed(2)}°. Using nearest land model cell. Location data: OpenStreetMap.` : "";
  }
  input.addEventListener("input", () => { version++; choices.hidden = true; msg.textContent = ""; });
  choices.addEventListener("change", () => {
    if (choices.value !== "") apply(matches[Number(choices.value)], true);
  });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const q = input.value.trim(), token = ++version;
    choices.hidden = true;
    if (!q) return;
    const preset = PLACES.find(p => squash(p.name) === squash(q));
    if (preset) { apply(preset); return; }
    msg.textContent = "Searching worldwide…";
    try {
      const rows = await geocode(q, () => token === version);
      if (token !== version) return;
      matches = rows.map(p => ({name: p.display_name, label: p.name || p.display_name, detail: p.display_name, type: "land", kind: "city", lat: Number(p.lat), lon: Number(p.lon)}));
      if (!matches.length) { msg.textContent = "No matches. Try adding the state or country."; return; }
      if (matches.length === 1) { apply(matches[0], true); return; }
      choices.replaceChildren(new Option("Choose a matching location", ""), ...matches.map((p,i) => new Option(p.name, String(i))));
      choices.hidden = false;
      msg.textContent = "Choose your intended location. Location data: OpenStreetMap.";
    } catch (err) {
      if (token === version) msg.textContent = "Worldwide search unavailable. Try again later or click the globe.";
    }
  });
}

function setupControls() {
  const list = $("dash-places");
  PLACES.forEach(p => list.appendChild(new Option(p.name)));

  $("dash-year").addEventListener("input", e => { stopPlay(); setYear(+e.target.value); });
  $("dash-play").addEventListener("click", togglePlay);
  document.querySelectorAll('input[name="dash-mode"]').forEach(r =>
    r.addEventListener("change", () => { state.mode = r.value; render(); }));
  $("dash-show-sea").addEventListener("change", e => { state.showSea = e.target.checked; render(); });
  $("dash-show-land").addEventListener("change", e => { state.showLand = e.target.checked; render(); });

  setupSearch("dash-a-form", "dash-a-input", "dash-a-msg", "a");
  setupSearch("dash-b-form", "dash-b-input", "dash-b-msg", "b");
}


// --------------------------------------------------
// Start
// --------------------------------------------------

export async function initDashboard({ a = "Niño 3.4", b = "San Diego" } = {}) {
  if (!$("dash-globe")) return;
  try {
    await loadData();
  } catch (err) {
    $("dash-globe-note").textContent =
      "Could not load the data in data/. Open this page through a local server (python3 -m http.server).";
    console.error(err);
    return;
  }
  setupTexture();
  state.a = withValues({ ...findPlace(a) });
  state.b = withValues({ ...findPlace(b) });
  $("dash-b-input").value = state.b.name;
  setupControls();
  setupGlobe();
  render();
}
