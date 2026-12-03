import { REGIONS } from "./regions.js";

const SCALE = 500, FILL = -32768;        // sst_annual.bin: int16, value / 500 = °C, -32768 = land
const BASELINE = [1850, 1879];           // anomalies are relative to this period

// Least-squares slope of values over years, in °C per decade.
function trendPerDecade(values) {
  const n = values.length, tbar = (n - 1) / 2;
  let num = 0, den = 0;
  values.forEach((v, t) => { num += (t - tbar) * v; den += (t - tbar) ** 2; });
  return (num / den) * 10;
}

export async function loadRegionSeries(base = "data/") {
  const [meta, buf] = await Promise.all([
    fetch(base + "sst_meta.json").then((r) => r.json()),
    fetch(base + "sst_annual.bin").then((r) => r.arrayBuffer()),
  ]);
  const a = new Int16Array(buf);
  const nT = meta.global_mean_sst.length;                    // 165 years: 1850..2014
  const nxc = meta.x.length >> 1, nyc = meta.y.length >> 1;  // 180 × 97 cells of 2°
  if (a.length !== nT * nxc * nyc) throw new Error("sst_annual.bin does not match sst_meta.json");

  const lon = Array.from({ length: nxc }, (_, I) => (meta.x[2 * I] + meta.x[2 * I + 1]) / 2);
  const lat = Array.from({ length: nyc }, (_, J) => (meta.y[2 * J] + meta.y[2 * J + 1]) / 2);
  const years = Array.from({ length: nT }, (_, k) => meta.start_year + k);
  const b0 = BASELINE[0] - meta.start_year, b1 = BASELINE[1] - meta.start_year;

  const regions = REGIONS.map((r) => {
    // Ocean cells inside the box, each with a cos(latitude) area weight.
    const cells = [];
    let wsum = 0;
    for (let J = 0; J < nyc; J++) {
      if (lat[J] < r.lat[0] || lat[J] > r.lat[1]) continue;
      const w = Math.cos((lat[J] * Math.PI) / 180);
      for (let I = 0; I < nxc; I++) {
        if (lon[I] < r.lon[0] || lon[I] > r.lon[1]) continue;
        if (a[J * nxc + I] === FILL) continue;                // land
        cells.push([J * nxc + I, w]);
        wsum += w;
      }
    }
    // Area-weighted mean SST for each year.
    const values = years.map((_, k) => {
      let s = 0;
      for (const [c, w] of cells) s += (a[k * nyc * nxc + c] / SCALE) * w;
      return s / wsum;
    });
    let base0 = 0;
    for (let k = b0; k <= b1; k++) base0 += values[k];
    base0 /= b1 - b0 + 1;
    const anomalies = values.map((v) => v - base0);
    return { ...r, nCells: cells.length, values, anomalies, trend: trendPerDecade(values) };
  });

  return { meta, years, regions };
}

// ---------- Chapter 4: "The Geography of Warming" ----------
// Draws into `container`. Needs d3 (v7) loaded as a global, and css/compare-regions.css.
// Two measures are kept apart on purpose:
//   total warming = mean(2005–2014) − mean(1850–1879)        (°C, difference of period averages)
//   fitted rate   = least-squares slope over 1850–2014        (°C per decade)
const TEMPLATE = `
  <div class="compare">
    <header class="cmp-head">
      <h2 class="cmp-title">Regional Patterns of Ocean Warming</h2>
      <p class="cmp-deck">Exploring sea surface temperature changes across regions</p>
    </header>
    <div class="cmp-prose cmp-intro"></div>

    <section class="cmp-section cmp-panel">
      <h3 class="cmp-h">How much has each region warmed?</h3>
      <p class="cmp-note">Change in average sea surface temperature, 1850–1879 to 2005–2014. Click two regions to compare them below.</p>
      <svg class="cmp-lolli" role="group" aria-label="Diverging dot plot of total warming for eight ocean regions, relative to the global ocean average"></svg>
      <p class="cmp-caption cmp-lolli-cap"></p>
    </section>

    <div class="cmp-prose cmp-bridge">
      <p>Comparing these two periods tells us how much each region has warmed, but what happened in the years in between?</p>
      <p>To explore this, we use each region's 1850–1879 average as a reference point. Values above zero indicate warmer temperatures than the historical average, while values below zero indicate cooler temperatures. This allows us to compare temperature changes across regions regardless of their naturally different temperatures.</p>
    </div>

    <section class="cmp-section cmp-panel">
      <h3 class="cmp-h">Two regions, side by side</h3>
      <h4 class="cmp-sub">Overall Warming</h4>
      <div class="cmp-pair">
        <label class="cmp-pick cmp-pick-a"><span><i class="swatch swatch-a"></i>Region A</span><select class="cmp-a"></select></label>
        <button type="button" class="cmp-swap" aria-label="Swap regions A and B">⇄</button>
        <label class="cmp-pick cmp-pick-b"><span><i class="swatch swatch-b"></i>Region B</span><select class="cmp-b"></select></label>
        <div class="cmp-stat cmp-stat-a"></div>
        <div class="cmp-stat cmp-stat-b"></div>
      </div>
      <p class="cmp-caption cmp-stat-cap">2005–2014 average compared with the 1850–1879 average.</p>
      <h4 class="cmp-sub cmp-sub-trend">Temperature Trends Over Time (1850–2014)</h4>
      <p class="compare-sub"></p>
      <svg class="compare-chart" role="img" aria-label="Annual and 10-year rolling average sea-surface temperature anomaly of two ocean regions, 1850 to 2014"></svg>
      <p class="cmp-chartcap">10-year rolling averages of temperature anomalies.</p>
      <p class="cmp-takeaway"><span class="cmp-take-main"></span></p>
      <p class="cmp-caption">Source: MIROC6 historical climate simulation, 1850–2014.</p>
    </section>

    <div class="cmp-prose cmp-outro">
      <p>Among these regions, the tropical Pacific is particularly important because variations in its sea surface temperatures, such as those associated with El Niño, can influence weather patterns in Southern California.</p>
      <p>To explore the relationship between ocean and land temperatures on a more local scale, let's take a closer look at San Diego.</p>
    </div>
    <div class="cmp-tip" hidden></div>
  </div>`;

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ROLL = 10;

function rolling(values, n) {                       // trailing mean; null until a full window exists
  return values.map((_, k) => (k < n - 1 ? null : d3.mean(values.slice(k - n + 1, k + 1))));
}

export async function initCompare(container, { base = "data/", a = "tropical-pacific", b = "california", header = true } = {}) {
  const { meta, years, regions } = await loadRegionSeries(base);
  container.innerHTML = TEMPLATE;
  const $ = (sel) => container.querySelector(sel);
  if (!header) $(".cmp-head").remove();
  const fmt = d3.format("+.3f"), fmt2 = d3.format("+.2f");
  const the = (r) => `the ${r.name}`;
  const The = (r) => `The ${r.name}`;

  // ----- measures -----
  const i0 = years.indexOf(2005);
  regions.forEach((r) => {
    r.then = d3.mean(r.values.slice(0, 30));                       // 1850–1879
    r.now = d3.mean(r.values.slice(i0));                           // 2005–2014
    r.warm = r.now - r.then;                                       // total warming
    r.roll = rolling(r.anomalies, ROLL);
  });
  const gm = meta.global_mean_sst;                                 // global-mean SST, 1850..2014
  const worldWarm = d3.mean(gm.slice(i0)) - d3.mean(gm.slice(0, 30));
  const order = d3.range(regions.length).sort((p, q) => regions[q].warm - regions[p].warm);

  // ----- intro, written from the data -----
  const top = regions[order[0]], bottom = regions[order.at(-1)];
  const ratio = bottom.warm > 0.02 ? top.warm / bottom.warm : null;
  let times = "";
  if (ratio) {
    const n = Math.round(ratio), near = ratio < n && n - ratio <= 0.3;
    times = ratio >= 1.5 && n <= 10 ? (near ? `nearly ${WORDS[n]} times` : `about ${WORDS[n]} times`) : `${ratio.toFixed(1)} times`;
  }
  $(".cmp-intro").innerHTML = ratio ? `
    <p>To measure long-term warming, we compare average sea surface temperatures from 1850–1879 (our historical baseline) and 2005–2014 (the last decade in our dataset). Using averages helps reduce the influence of short-term temperature fluctuations.</p>
    <p>In our climate model, the global average sea surface temperature increased by <b>${worldWarm.toFixed(2)}°C</b>, but warming was not evenly distributed across regions.</p>
    <div class="cmp-hl">
      <div class="cmp-hl-item"><span class="cmp-hl-num cmp-hl-hot">${fmt2(top.warm)} °C</span><span class="cmp-hl-lab">${top.name}</span></div>
      <span class="cmp-hl-mid">vs.</span>
      <div class="cmp-hl-item"><span class="cmp-hl-num cmp-hl-cool">${fmt2(bottom.warm)} °C</span><span class="cmp-hl-lab">${bottom.name}</span></div>
    </div>
    <p>${The(top)} warmed <b>${times} as much</b> as ${the(bottom)}. Explore the eight regions below to see how their warming compares.</p>`
    : `<p>On average, this model's ocean warmed by ${fmt2(worldWarm)} °C. ${The(top)} warmed ${fmt2(top.warm)} °C, ${the(bottom)} only ${fmt2(bottom.warm)} °C. Here is how all eight compare.</p>`;
  $(".cmp-lolli-cap").textContent = regions.every((r) => r.warm > 0)
    ? "All eight regions experienced warming, but some warmed more than the global average."
    : "Some regions warmed more than the global average.";

  // ----- state and controls -----
  const selA = $(".cmp-a"), selB = $(".cmp-b");
  regions.forEach((r, i) => { selA.add(new Option(r.name, i)); selB.add(new Option(r.name, i)); });
  const state = {
    a: Math.max(0, regions.findIndex((r) => r.id === a)),
    b: Math.max(0, regions.findIndex((r) => r.id === b)),
    next: "a",                                                     // which slot the next click on the dot plot replaces
  };
  selA.value = state.a; selB.value = state.b;
  const READOUT = "Hover over the chart to explore temperature changes over time.";
  const sub = $(".compare-sub"), svg = d3.select($(".compare-chart"));
  const tip = $(".cmp-tip");

  // ======================= diverging lollipop =======================
  const lol = d3.select($(".cmp-lolli"));
  function buildLolli() {
    const W = lol.node().clientWidth;
    if (!W) return;
    const stacked = W < 600, rh = stacked ? 60 : 44, headH = 62, left = stacked ? 0 : 236, pad = stacked ? 80 : 64;
    const hmax = d3.max(regions, (r) => Math.abs(r.warm - worldWarm)) || 0.1;
    const x = d3.scaleLinear([worldWarm - hmax, worldWarm + hmax], [left + pad, W - pad]);
    const c0 = x(worldWarm), bodyH = order.length * rh;
    lol.attr("height", headH + bodyH + 6).selectAll("*").remove();
    const g = lol.append("g").attr("transform", `translate(0,${headH})`);

    g.append("rect").attr("class", "lol-bg lol-bg-below").attr("x", left).attr("y", -50).attr("width", c0 - left).attr("height", bodyH + 50);
    g.append("rect").attr("class", "lol-bg lol-bg-above").attr("x", c0).attr("y", -50).attr("width", W - c0).attr("height", bodyH + 50);
    g.append("text").attr("class", "lol-side lol-side-below").attr("x", c0 - 10).attr("y", -34).attr("text-anchor", "end").text(stacked ? "← Below average" : "← Below global average");
    g.append("text").attr("class", "lol-side lol-side-above").attr("x", c0 + 10).attr("y", -34).attr("text-anchor", "start").text(stacked ? "Above average →" : "Above global average →");
    g.append("text").attr("class", "lol-center").attr("x", c0).attr("y", -12).attr("text-anchor", "middle").text(`Global ocean average ${fmt2(worldWarm)} °C`);
    g.append("line").attr("class", "lol-axis").attr("x1", c0).attr("x2", c0).attr("y1", -6).attr("y2", bodyH);

    order.forEach((i, k) => {
      const r = regions[i], d = r.warm - worldWarm, above = d >= 0, side = above ? "above" : "below";
      const y0 = k * rh, cy = stacked ? y0 + 42 : y0 + rh / 2, ny = stacked ? y0 + 16 : cy, px = x(r.warm);
      const row = g.append("g").attr("class", "lol-row").attr("data-i", i).attr("tabindex", 0).attr("role", "button")
        .attr("aria-label", `${r.name}: ${fmt2(r.warm)} °C total warming, ${Math.abs(d).toFixed(2)} °C ${above ? "above" : "below"} the global average. Select to compare.`);
      row.append("rect").attr("class", "lol-hit").attr("x", 0).attr("y", y0).attr("width", W).attr("height", rh);
      row.append("line").attr("class", `lol-stem lol-${side}`).attr("x1", c0).attr("x2", px).attr("y1", cy).attr("y2", cy);
      row.append("circle").attr("class", `lol-dot lol-${side}`).attr("cx", px).attr("cy", cy).attr("r", 7);
      row.append("circle").attr("class", "lol-ring lol-ring-a").attr("cx", px).attr("cy", cy).attr("r", 13).attr("opacity", 0);
      row.append("circle").attr("class", "lol-ring lol-ring-b").attr("cx", px).attr("cy", cy).attr("r", 13).attr("opacity", 0);
      row.append("text").attr("class", "lol-val").attr("x", px + (above ? 18 : -18)).attr("y", cy).attr("dy", "0.34em")
        .attr("text-anchor", above ? "start" : "end").text(`${fmt2(r.warm)} °C`);
      [["a", 11], ["b", 33]].forEach(([c, bx]) => {
        row.append("circle").attr("class", `lol-badge lol-badge-${c}`).attr("cx", bx).attr("cy", ny).attr("r", 9).attr("opacity", 0);
        row.append("text").attr("class", `lol-badge-t lol-badget-${c}`).attr("x", bx).attr("y", ny).attr("dy", "0.34em").attr("text-anchor", "middle").attr("opacity", 0).text(c.toUpperCase());
      });
      row.append("text").attr("class", "lol-name").attr("x", 56).attr("y", ny).attr("dy", "0.34em").text(r.name);

      row.on("click", () => pick(i))
        .on("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(i); } })
        .on("pointermove", (e) => showTip(e, r, d)).on("pointerleave", hideTip).on("blur", hideTip);
    });
    markLolli(false);
  }

  function markLolli(animate = true) {
    lol.selectAll(".lol-row").each(function () {
      const row = d3.select(this), i = +this.dataset.i, isA = i === state.a, isB = i === state.b;
      const t = (s) => (animate ? s.transition().duration(260) : s);
      t(row.select(".lol-ring-a")).attr("opacity", isA ? 1 : 0);
      t(row.select(".lol-ring-b")).attr("opacity", isB ? 1 : 0).attr("r", isA && isB ? 18 : 13);
      t(row.select(".lol-badge-a")).attr("opacity", isA ? 1 : 0);
      t(row.select(".lol-badget-a")).attr("opacity", isA ? 1 : 0);
      t(row.select(".lol-badge-b")).attr("opacity", isB ? 1 : 0);
      t(row.select(".lol-badget-b")).attr("opacity", isB ? 1 : 0);
      row.select(".lol-name").classed("is-sel", isA || isB);
    });
  }

  function pick(i) {                                               // each click replaces the older of the two picks
    if (i === state.a || i === state.b) return;
    state[state.next] = i;
    state.next = state.next === "a" ? "b" : "a";
    selA.value = state.a; selB.value = state.b;
    update(true);
  }

  function showTip(e, r, d) {
    tip.hidden = false;
    tip.innerHTML = `<b>${r.name}</b><br>Total warming: ${fmt2(r.warm)} °C<br>${Math.abs(d).toFixed(2)} °C ${d >= 0 ? "above" : "below"} the global average`;
    const [px, py] = d3.pointer(e, container), w = container.clientWidth;
    tip.style.left = `${Math.max(100, Math.min(w - 100, px))}px`;
    tip.style.top = `${py - 14}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  // ======================= key statistics =======================
  function drawStats() {
    const stat = (r) => `<div class="cmp-stat-num">${fmt2(r.warm)} °C</div>`;
    $(".cmp-stat-a").innerHTML = stat(regions[state.a]);
    $(".cmp-stat-b").innerHTML = stat(regions[state.b]);
  }

  // ======================= takeaway (difference in total warming, °C) =======================
  function drawTakeaway() {
    const A = regions[state.a], B = regions[state.b];
    const shown = (r) => Math.round(r.warm * 100) / 100;        // the value displayed above the chart
    const hi = shown(A) >= shown(B) ? A : B, lo = hi === A ? B : A, d = Math.round((shown(hi) - shown(lo)) * 100) / 100;
    const deg = (v) => `${Math.abs(v).toFixed(2)}°C`;
    let main;
    if (state.a === state.b) main = "Pick two different regions to compare.";
    else if (d === 0) main = `${The(A)} and ${the(B)} experienced about the same change in sea surface temperature.`;
    else if (hi.warm > 0 && lo.warm < 0) main = `${The(hi)} warmed by ${deg(hi.warm)}, while ${the(lo)} cooled by ${deg(lo.warm)}.`;
    else if (hi.warm <= 0) main = `${The(lo)} cooled ${deg(d)} more than ${the(hi)}.`;
    else main = `${The(hi)} warmed ${deg(d)} more than ${the(lo)}.`;
    $(".cmp-take-main").textContent = main;
  }

  // ======================= line chart =======================
  // One y-range for every pair, from the 10-year rolling averages of all eight regions (plus a little padding).
  const rollAll = regions.flatMap((r) => r.roll.filter((v) => v != null)).concat(0);
  const [rLo, rHi] = d3.extent(rollAll), padY = (rHi - rLo) * 0.08;
  const yDomain = d3.scaleLinear([rLo - padY, rHi + padY], [0, 1]).nice(5).domain();
  const lineAnn = d3.line().defined((v) => v != null).curve(d3.curveLinear);
  let ctx = null;

  function buildChart() {
    const W = svg.node().clientWidth, H = svg.node().clientHeight;
    if (!W) return;
    const labels = W >= 600;
    const M = { top: 24, right: labels ? 172 : 12, bottom: 28, left: 40 };
    const iw = W - M.left - M.right, ih = H - M.top - M.bottom;
    svg.selectAll("*").remove();
    const x = d3.scaleLinear([years[0], years.at(-1)], [0, iw]);
    const y = d3.scaleLinear(yDomain, [ih, 0]);
    const g = svg.append("g").attr("transform", `translate(${M.left},${M.top})`);

    g.append("g").attr("class", "cmp-grid").call(d3.axisLeft(y).ticks(5).tickSize(-iw).tickFormat(""))
      .call((s) => s.select(".domain").remove());
    g.append("g").attr("class", "cmp-axis").attr("transform", `translate(0,${ih})`)
      .call(d3.axisBottom(x).ticks(iw < 450 ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
    g.append("g").attr("class", "cmp-axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1f")).tickSize(0).tickPadding(8))
      .call((s) => s.select(".domain").remove());
    g.append("text").attr("class", "cmp-ytitle").attr("x", -M.left + 2).attr("y", -10).text("Temperature difference from historical average (°C)");
    g.append("line").attr("class", "cmp-zero").attr("x1", 0).attr("x2", iw).attr("y1", y(0)).attr("y2", y(0));

    const parts = {};
    ["a", "b"].forEach((c) => {
      const s = g.append("g").attr("class", `cmp-s cmp-s-${c}`);
      parts[c] = {
        roll: s.append("path").attr("class", "cmp-roll"),
        end: s.append("circle").attr("class", "cmp-end").attr("r", 4),
        label: labels ? s.append("text").attr("class", "cmp-endlabel").attr("x", iw + 10).attr("dy", "0.34em") : null,
      };
    });

    const cursor = g.append("line").attr("class", "cmp-cursor").attr("y1", 0).attr("y2", ih).style("display", "none");
    const dots = { a: g.append("circle").attr("class", "cmp-dot cmp-dot-a").attr("r", 4.5).style("display", "none"),
                   b: g.append("circle").attr("class", "cmp-dot cmp-dot-b").attr("r", 4.5).style("display", "none") };
    const show = (e) => {
      const A = regions[state.a], B = regions[state.b];
      const px = d3.pointer(e, g.node())[0];
      const k = Math.max(0, Math.min(years.length - 1, Math.round(x.invert(px) - years[0])));
      const cx = x(years[k]);
      cursor.attr("x1", cx).attr("x2", cx).style("display", null);
      const put = (dot, r) => { const v = r.roll[k]; if (v == null) dot.style("display", "none"); else dot.attr("cx", cx).attr("cy", y(v)).style("display", null); };
      put(dots.a, A); put(dots.b, B);
      const part = (r, c) => `<span class="c-${c}">${r.name} ${r.roll[k] == null ? "–" : `${fmt2(r.roll[k])} °C`}</span>`;
      sub.innerHTML = `<b>${years[k]}</b> · 10-year average: ${part(A, "a")} · ${part(B, "b")}`;
    };
    const hide = () => { cursor.style("display", "none"); dots.a.style("display", "none"); dots.b.style("display", "none"); sub.textContent = READOUT; };
    g.append("rect").attr("class", "cmp-overlay").attr("width", iw).attr("height", ih)
      .on("pointermove", show).on("pointerdown", show).on("pointerleave", hide);

    ctx = { x, y, iw, ih, parts, labels };
    paint(false);
  }

  function paint(animate) {
    if (!ctx) return;
    const { x, y, iw, parts, labels } = ctx;
    const ys = {};
    ["a", "b"].forEach((c) => { ys[c] = y(regions[state[c]].roll.at(-1)); });
    if (labels && Math.abs(ys.a - ys.b) < 16) {                    // keep the two end labels from overlapping
      const mid = (ys.a + ys.b) / 2, up = ys.a <= ys.b ? "a" : "b", dn = up === "a" ? "b" : "a";
      ys[up] = mid - 8; ys[dn] = mid + 8;
    }
    ["a", "b"].forEach((c) => {
      const r = regions[state[c]], p = parts[c];
      const T = (s) => (animate ? s.transition().duration(700).ease(d3.easeCubicInOut) : s);
      T(p.roll).attr("d", lineAnn.x((_, k) => x(years[0] + k)).y((v) => y(v))(r.roll));
      T(p.end).attr("cx", iw).attr("cy", y(r.roll.at(-1)));
      if (p.label) { p.label.text(r.name); T(p.label).attr("y", ys[c]); }
    });
  }

  // ======================= wiring =======================
  function update(animate = true) {
    state.a = +selA.value; state.b = +selB.value;
    markLolli(animate); drawStats(); drawTakeaway(); paint(animate);
    if (!animate) sub.textContent = READOUT;
  }
  selA.addEventListener("change", () => update(true));
  selB.addEventListener("change", () => update(true));
  $(".cmp-swap").addEventListener("click", () => { [selA.value, selB.value] = [selB.value, selA.value]; update(true); });

  let lastW = 0;
  new ResizeObserver(() => {
    const w = container.clientWidth;
    if (!w || w === lastW) return;                                 // ignore height-only changes
    lastW = w; buildLolli(); buildChart();
  }).observe(container);
  buildLolli(); buildChart(); update(false);

  return { setRegions(idA, idB) {                                  // lets other code (e.g. scroll steps) drive it
    const i = regions.findIndex((r) => r.id === idA), j = regions.findIndex((r) => r.id === idB);
    if (i >= 0 && j >= 0) { selA.value = i; selB.value = j; update(true); }
  } };
}
