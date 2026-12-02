// San Diego: the nearest land cell and the nearest ocean cell in the MIROC6 historical run (1850–2014).
// Draws into `container`. Needs d3 (v7) as a global and css/sandiego.css.
// Data: sst_meta.json + sst_annual.bin (2° ocean grid, °C) and land_meta.json + land_temp.bin (1° land grid, centi-°C).
// As in Chapter 4, anomalies are measured against each cell's own 1850–1879 average, and
//   total warming = mean(2005–2014) − mean(1850–1879),  fitted rate = least-squares slope over 1850–2014 (°C/decade).
const SD = { name: "San Diego", lat: 32.72, lon: -117.16 };
const SST_SCALE = 500, SST_FILL = -32768, LAND_SCALE = 100;
const BASELINE = [1850, 1879], ROLL = 10;

const mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
function slopePerDecade(v) {
  const n = v.length, tb = (n - 1) / 2; let num = 0, den = 0;
  v.forEach((y, t) => { num += (t - tb) * y; den += (t - tb) ** 2; });
  return (num / den) * 10;
}
const rolling = (v, n) => v.map((_, k) => (k < n - 1 ? null : mean(v.slice(k - n + 1, k + 1))));

export async function loadSanDiego(base = "data/") {
  const [sm, sb, lm, lb] = await Promise.all([
    fetch(base + "sst_meta.json").then((r) => r.json()),
    fetch(base + "sst_annual.bin").then((r) => r.arrayBuffer()),
    fetch(base + "land_meta.json").then((r) => r.json()),
    fetch(base + "land_temp.bin").then((r) => r.arrayBuffer()),
  ]);
  const sst = new Int16Array(sb), tas = new Int16Array(lb);
  const nT = sm.global_mean_sst.length, nxc = sm.x.length >> 1, nyc = sm.y.length >> 1;
  if (sst.length !== nT * nxc * nyc) throw new Error("sst_annual.bin does not match sst_meta.json");
  const years = Array.from({ length: nT }, (_, k) => sm.start_year + k);
  const N = lm.lat.length;
  if (tas.length !== N * lm.years.length || lm.years.length !== nT) throw new Error("land_temp.bin does not match land_meta.json");

  // nearest ocean cell on the 2° grid (a cell with data in every year)
  const lon360 = SD.lon < 0 ? SD.lon + 360 : SD.lon, cosL = Math.cos((SD.lat * Math.PI) / 180);
  let sea = null;
  for (let J = 0; J < nyc; J++) for (let I = 0; I < nxc; I++) {
    const lo = (sm.x[2 * I] + sm.x[2 * I + 1]) / 2, la = (sm.y[2 * J] + sm.y[2 * J + 1]) / 2;
    const d = Math.hypot(la - SD.lat, (lo - lon360) * cosL);
    if (sea && d >= sea.d) continue;
    let ok = true;
    for (let t = 0; t < nT && ok; t++) if (sst[t * nyc * nxc + J * nxc + I] === SST_FILL) ok = false;
    if (ok) sea = { I, J, lat: la, lon: lo, d };
  }
  const seaVals = years.map((_, t) => sst[t * nyc * nxc + sea.J * nxc + sea.I] / SST_SCALE);

  // nearest land cell on the 1° grid
  let land = null;
  for (let i = 0; i < N; i++) {
    const d = Math.hypot(lm.lat[i] - SD.lat, (lm.lon[i] - SD.lon) * cosL);
    if (!land || d < land.d) land = { i, lat: lm.lat[i], lon: lm.lon[i], d };
  }
  const landVals = years.map((_, t) => tas[t * N + land.i] / LAND_SCALE);

  const series = (id, name, cell, values) => {
    const b0 = BASELINE[0] - years[0], b1 = BASELINE[1] - years[0];
    const base0 = mean(values.slice(b0, b1 + 1));
    const anomalies = values.map((v) => v - base0);
    const then = base0, now = mean(values.slice(years.indexOf(2005)));
    const short = id === "land" ? "Air" : "Sea surface";
    return { id, name, short, cell, values, anomalies, roll: rolling(anomalies, ROLL), then, now, warm: now - then, trend: slopePerDecade(values) };
  };
  return { years, land: series("land", "Land air temperature", land, landVals), sea: series("sea", "Sea surface temperature", sea, seaVals) };
}

const TEMPLATE = `
  <div class="sd">
    <header class="sd-head">
      <h2 class="sd-title">Zooming in on San Diego</h2>
      <p class="sd-deck">Comparing temperature changes on land and at sea</p>
    </header>
    <div class="sd-prose sd-intro"></div>

    <section class="sd-block">
      <div class="sd-stats">
        <div class="sd-stat sd-stat-land"></div>
        <div class="sd-stat sd-stat-sea"></div>
      </div>
      <p class="sd-note">Temperature change between the 1850–1879 and 2005–2014 averages.</p>
      <p class="sd-readout"></p>
      <svg class="sd-chart" role="img" aria-label="10-year rolling average temperature anomaly of near-surface air temperature over land and sea surface temperature near San Diego, 1850 to 2014"></svg>
      <p class="sd-chartcap">10-year rolling averages of temperature anomalies, each against its own 1850–1879 average.</p>
      <div class="sd-takeaway">
        <h3 class="sd-take-h">Similar warming patterns on land and at sea</h3>
        <p class="sd-take-p">Despite some differences in the amount of warming, near-surface air temperatures and sea surface temperatures near San Diego followed similar patterns throughout the historical period. Both experienced periods of cooling and warming, with a noticeable increase toward the end of the record.</p>
      </div>
      <p class="sd-source">Source: MIROC6 historical climate simulation (1850–2014), using the model grid cells nearest San Diego. These are model results, not local temperature observations.</p>
      <details class="sd-method">
        <summary>Data &amp; methodology</summary>
        <ul>
          <li><b>Data.</b> A single run of the MIROC6 climate model's historical simulation, 1850–2014: sea surface temperature on a 2° grid and near-surface air temperature over land on a 1° grid.</li>
          <li><b>Cells.</b> The sea surface line is the nearest ocean cell to San Diego (cell centre <span class="sd-sea-pos"></span>). The air temperature line is the nearest land cell (<span class="sd-land-pos"></span>). They are different model grids, and neither is a local observation.</li>
          <li><b>Anomaly.</b> A cell's yearly value minus its own average over 1850–1879.</li>
          <li><b>Total warming (°C).</b> The average of 2005–2014 minus the average of 1850–1879.</li>
          <li><b>Fitted rate (°C per decade).</b> The slope of a straight line fitted to all 165 years: <span class="sd-rates"></span>.</li>
          <li><b>Rolling average.</b> Each point is the mean of that year and the nine before it, so the lines start in 1859.</li>
        </ul>
      </details>
    </section>

    <p class="sd-prose sd-outro">Temperature changes are only one part of understanding San Diego's climate. Ocean temperature patterns can also influence weather conditions on land, including rainfall. Next, we explore how precipitation has varied over time and how El Niño can influence rainfall in Southern California.</p>
  </div>`;

export async function initSanDiego(container, { base = "data/", header = true } = {}) {
  const { years, land, sea } = await loadSanDiego(base);
  container.innerHTML = TEMPLATE;
  const $ = (s) => container.querySelector(s);
  if (!header) $(".sd-head").remove();
  const fmt = d3.format("+.3f"), fmt2 = d3.format("+.2f");
  const place = (c) => `${Math.abs(c.lat).toFixed(1)}°${c.lat < 0 ? "S" : "N"}, ${Math.abs(c.lon > 180 ? c.lon - 360 : c.lon).toFixed(1)}°${c.lon > 180 || c.lon < 0 ? "W" : "E"}`;
  $(".sd-sea-pos").textContent = place(sea.cell);
  $(".sd-land-pos").textContent = place(land.cell);

  const deg = (v) => `${fmt2(v).replace("-", "−")}°C`.replace("+", "");
  $(".sd-intro").innerHTML = `
    <p>After exploring how sea surface temperatures vary across ocean regions, let's take a closer look at San Diego. Its coastal location provides an opportunity to compare how temperatures over land and in nearby ocean waters have changed over time.</p>
    <p>Between 1850–1879 and 2005–2014, near-surface air temperatures over land increased by <b>${deg(land.warm)}</b>, while nearby sea surface temperatures increased by <b>${deg(sea.warm)}</b> in our climate model.</p>`;
  $(".sd-rates").textContent = `${fmt(land.trend)} °C per decade for near-surface air temperature over land, ${fmt(sea.trend)} °C per decade for sea surface temperature`;

  const stat = (r, cls, label, sub) => `<div class="sd-stat-name">${label}</div><div class="sd-stat-sub">${sub}</div><div class="sd-stat-num">${fmt2(r.warm)} °C</div>`;
  $(".sd-stat-land").innerHTML = stat(land, "land", "Near-surface air temperature", "Land near San Diego");
  $(".sd-stat-sea").innerHTML = stat(sea, "sea", "Sea surface temperature", "Ocean near San Diego");

  // ---- chart ----
  const svg = d3.select($(".sd-chart")), readout = $(".sd-readout"), READOUT = "Hover or drag across the chart to read a year.";
  readout.textContent = READOUT;
  const rolls = [...land.roll, ...sea.roll].filter((v) => v != null).concat(0);
  const [lo0, hi0] = d3.extent(rolls), pad = (hi0 - lo0) * 0.08;
  const yDomain = d3.scaleLinear([lo0 - pad, hi0 + pad], [0, 1]).nice(5).domain();
  const line = d3.line().defined((v) => v != null);

  function build() {
    const W = svg.node().clientWidth, H = svg.node().clientHeight;
    if (!W) return;
    const labels = W >= 600, longLab = W >= 780, M = { top: 24, right: !labels ? 12 : longLab ? 170 : 78, bottom: 28, left: 40 };
    const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
    svg.selectAll("*").remove();
    const x = d3.scaleLinear([years[0], years.at(-1)], [0, iw]), y = d3.scaleLinear(yDomain, [ih, 0]);
    const g = svg.append("g").attr("transform", `translate(${M.left},${M.top})`);
    g.append("g").attr("class", "sd-grid").call(d3.axisLeft(y).ticks(5).tickSize(-iw).tickFormat("")).call((s) => s.select(".domain").remove());
    g.append("g").attr("class", "sd-axis").attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(iw < 450 ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
    g.append("g").attr("class", "sd-axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1f")).tickSize(0).tickPadding(8)).call((s) => s.select(".domain").remove());
    g.append("text").attr("class", "sd-ytitle").attr("x", -M.left + 2).attr("y", -10).text("°C vs. cell's 1850–1879 average");
    g.append("line").attr("class", "sd-zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));

    const ys = { land: y(land.roll.at(-1)), sea: y(sea.roll.at(-1)) };
    if (labels && Math.abs(ys.land - ys.sea) < 16) {
      const mid = (ys.land + ys.sea) / 2, up = ys.land <= ys.sea ? "land" : "sea", dn = up === "land" ? "sea" : "land";
      ys[up] = mid - 8; ys[dn] = mid + 8;
    }
    [land, sea].forEach((r) => {
      const s = g.append("g").attr("class", `sd-s sd-s-${r.id}`);
      s.append("path").attr("class", "sd-roll").attr("d", line.x((_, k) => x(years[0] + k)).y((v) => y(v))(r.roll));
      s.append("circle").attr("class", "sd-end").attr("r", 4).attr("cx", iw).attr("cy", y(r.roll.at(-1)));
      if (labels) s.append("text").attr("class", "sd-endlabel").attr("x", iw + 10).attr("y", ys[r.id]).attr("dy", "0.34em").text(longLab ? r.name : r.short);
    });

    const cursor = g.append("line").attr("class", "sd-cursor").attr("y1", 0).attr("y2", ih).style("display", "none");
    const dots = { land: g.append("circle").attr("class", "sd-dot sd-dot-land").attr("r", 4.5).style("display", "none"),
                   sea: g.append("circle").attr("class", "sd-dot sd-dot-sea").attr("r", 4.5).style("display", "none") };
    const show = (e) => {
      const k = Math.max(0, Math.min(years.length - 1, Math.round(x.invert(d3.pointer(e, g.node())[0]) - years[0]))), cx = x(years[k]);
      cursor.attr("x1", cx).attr("x2", cx).style("display", null);
      [land, sea].forEach((r) => { const v = r.roll[k], d = dots[r.id]; if (v == null) d.style("display", "none"); else d.attr("cx", cx).attr("cy", y(v)).style("display", null); });
      const part = (r) => `<span class="c-${r.id}">${r.short} ${fmt2(r.anomalies[k])} °C${r.roll[k] == null ? "" : ` (10-yr avg ${fmt2(r.roll[k])})`}</span>`;
      readout.innerHTML = `<b>${years[k]}</b> · ${part(land)} · ${part(sea)}`;
    };
    const hide = () => { cursor.style("display", "none"); dots.land.style("display", "none"); dots.sea.style("display", "none"); readout.textContent = READOUT; };
    g.append("rect").attr("class", "sd-overlay").attr("width", iw).attr("height", ih).on("pointermove", show).on("pointerdown", show).on("pointerleave", hide);
  }
  let lastW = 0;
  new ResizeObserver(() => { const w = container.clientWidth; if (!w || w === lastW) return; lastW = w; build(); }).observe(container);
  build();
}
