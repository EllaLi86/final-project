// Scroll-driven global-mean SST line for #global-viz.
// Each text step in #global-scrolly reveals the line up to the end of its period, and the
// step text is computed from the data, so the numbers always match the chart.
// Needs d3 v7, the "step-change" event from main.js, and the .gl styles in climate-panels.css.

const PERIODS = [[1850, 1900], [1900, 1980], [1980, null]]; // null = last year in the data
const f = (v, d = 2, sign = false) => (sign && v > 0 ? "+" : "") + v.toFixed(d);

function slopePerYear(pts) { // ordinary least squares, °C per year
  const mx = d3.mean(pts, d => d[0]), my = d3.mean(pts, d => d[1]);
  let sxx = 0, sxy = 0;
  pts.forEach(([x, y]) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); });
  return sxy / sxx;
}

export function initGlobalLine(container, meta) {
  const first = meta.start_year, vals = meta.global_mean_sst;
  const rows = vals.map((v, i) => ({ year: first + i, v }));
  const last = rows.at(-1).year;
  const per = PERIODS.map(([a, b]) => [Math.max(a, first), b ?? last]);
  const seg = ([a, b]) => rows.filter(d => d.year >= a && d.year <= b);
  const base = d3.mean(seg(per[0]), d => d.v);
  const rate = per.map(p => slopePerYear(seg(p).map(d => [d.year, d.v])) * 10); // °C per decade
  const recent = d3.mean(rows.filter(d => d.year > last - 10), d => d.v);

  // Step text, written from the data.
  const ratio = rate[1] > 0.005 && rate[2] > rate[1]
    ? `, about ${(rate[2] / rate[1]).toFixed(1)} times the rate in ${per[1][0]}–${per[1][1]}` : "";
  const text = [
    `${per[0][0]} to ${per[0][1]}: the global ocean surface averaged ${f(base)} °C, and its trend was ${f(rate[0], 3, true)} °C per decade.`,
    `${per[1][0]} to ${per[1][1]}: the trend was ${f(rate[1], 3, true)} °C per decade.`,
    `${per[2][0]} to ${per[2][1]}: the trend was ${f(rate[2], 3, true)} °C per decade${ratio}. The last ten years averaged ${f(recent - base, 2, true)} °C relative to ${per[0][0]}–${per[0][1]}.`,
  ];
  document.querySelectorAll("#global-scrolly .step").forEach(el => {
    const p = el.querySelector("p"), n = +el.dataset.step;
    if (p && text[n - 1]) p.textContent = text[n - 1];
  });

  container.querySelector("span")?.remove();
  container.classList.add("gl");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let cur = first, step = 0, W = 0, nodes = null;

  const valueAt = yr => {
    const i = Math.max(0, Math.min(rows.length - 1, yr - first)), i0 = Math.floor(i), i1 = Math.min(rows.length - 1, i0 + 1);
    return rows[i0].v + (rows[i1].v - rows[i0].v) * (i - i0);
  };

  function build() {
    W = Math.max(320, Math.round(container.clientWidth));
    const H = Math.max(300, Math.round(container.clientHeight));
    container.innerHTML = "";
    const m = { t: 30, r: 28, b: 36, l: 54 };
    const svg = d3.select(container).append("svg").attr("viewBox", `0 0 ${W} ${H}`)
      .attr("role", "img").attr("aria-label", "Global-mean sea surface temperature by year");
    const x = d3.scaleLinear([first, last], [m.l, W - m.r]);
    const y = d3.scaleLinear(d3.extent(vals), [H - m.b, m.t]).nice();
    svg.append("clipPath").attr("id", "gl-clip").append("rect").attr("x", m.l - 4).attr("y", 0).attr("height", H);
    const band = svg.append("rect").attr("class", "gl-band").attr("y", m.t).attr("height", H - m.t - m.b).attr("opacity", 0);
    const bandLabel = svg.append("text").attr("class", "gl-bandlabel").attr("y", m.t - 10).attr("text-anchor", "middle").attr("opacity", 0);
    svg.append("g").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(W < 600 ? 5 : 9).tickFormat(d3.format("d")).tickSizeOuter(0));
    svg.append("g").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(".1~f")).tickSizeOuter(0));
    svg.append("text").attr("x", m.l).attr("y", 14).text("Global-mean SST (°C)");
    svg.append("line").attr("class", "gl-base").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(base)).attr("y2", y(base));
    svg.append("text").attr("x", W - m.r).attr("y", y(base) - 6).attr("text-anchor", "end").text(`${per[0][0]}–${per[0][1]} average`);
    svg.append("path").attr("class", "gl-line").attr("clip-path", "url(#gl-clip)")
      .attr("d", d3.line().x(d => x(d.year)).y(d => y(d.v))(rows));
    const dot = svg.append("circle").attr("class", "gl-dot").attr("r", 5.5);
    const read = svg.append("text").attr("class", "gl-read");
    nodes = { x, y, band, bandLabel, dot, read, clip: svg.select("#gl-clip rect"), m };
    setCur(cur);
    if (step) showBand(step, 0);
  }

  function setCur(yr) {
    cur = yr;
    const { x, y, dot, read, clip, m } = nodes, v = valueAt(yr), cx = x(yr);
    clip.attr("width", Math.max(0, cx - m.l + 4));
    dot.attr("cx", cx).attr("cy", y(v)).attr("opacity", yr > first + 0.05 ? 1 : 0);
    read.attr("opacity", yr > first + 0.05 ? 1 : 0).attr("x", cx + (cx < W * 0.25 ? 10 : -10))
      .attr("text-anchor", cx < W * 0.25 ? "start" : "end").attr("y", y(v) - 12)
      .text(`${Math.round(yr)}: ${f(v)} °C`);
  }

  function showBand(n, dur) {
    const { x, band, bandLabel } = nodes, [a, b] = per[n - 1];
    band.transition().duration(dur).attr("x", x(a)).attr("width", x(b) - x(a)).attr("opacity", 0.07);
    bandLabel.transition().duration(dur).attr("x", x((a + b) / 2)).attr("opacity", 1).text(`${a}–${b}`);
    bandLabel.text(`${a}–${b}`);
  }

  function goTo(n) {
    step = n;
    const end = per[n - 1][1], dur = reduce ? 0 : 1000;
    showBand(n, dur);
    nodes.dot.interrupt().transition().duration(dur).ease(d3.easeCubicInOut)
      .tween("draw", () => { const i = d3.interpolateNumber(cur, end); return u => setCur(i(u)); });
  }

  build();
  window.addEventListener("step-change", e => { if (e.detail.id === "global-scrolly" && e.detail.step) goTo(e.detail.step); });
  let lastW = W;
  new ResizeObserver(() => { if (Math.round(container.clientWidth) !== lastW) { build(); lastW = W; } }).observe(container);
}
