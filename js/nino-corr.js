// El Niño strength vs ocean warming. Fills one slot; needs the page's global d3 and data/nino34.json
// (made by export_nino34.py). Styles are injected, so there is no CSS file to add.
//
//   import { initNinoCorr } from "./js/nino-corr.js";
//   initNinoCorr(document.getElementById("nino-corr-viz"), { base: "data/" });

const BASE = [1850, 1879];     // global warming is measured against this period
const THRESH = 0.5;            // °C: a winter at or above this counts as El Niño, at or below -0.5 as La Niña
const RED = "#c8321f", BLUE = "#2b6a99";
const f2 = d3.format("+.2f");

export async function initNinoCorr(el, { base = "data/" } = {}) {
  if (!el) return;
  el.classList.remove("viz-slot");
  el.innerHTML = `
    <div class="nc-controls" role="radiogroup" aria-label="Which winters to use">
      <label><input type="radio" name="nc-set" value="nino" checked> El Niño winters only (≥ +0.5 °C)</label>
      <label><input type="radio" name="nc-set" value="all"> All winters (including La Niña)</label>
    </div>
    <p class="nc-stat" id="nc-stat" role="status"></p>
    <div class="nc-grid">
      <figure><figcaption>Warmer ocean vs. El Niño strength (one dot per winter, 1850 in dark blue to 2014 in dark red)</figcaption><svg id="nc-scatter"></svg></figure>
    </div>
    <p class="nc-hover" id="nc-hover">Hover a dot to see the year.</p>`;
  injectStyle();

  let d;
  try {
    d = await fetch(base + "nino34.json").then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  } catch (err) { el.textContent = `Could not load ${base}nino34.json. Run export_nino34.py first.`; console.error(err); return; }

  const g0 = d3.mean(d.global_sst.filter((_, i) => d.years[i] >= BASE[0] && d.years[i] <= BASE[1]));
  const rows = d.years.map((year, i) => ({ year, nino: d.nino34_djf[i], warm: d.global_sst[i] - g0 }));
  const first = rows[0].year, last = rows[rows.length - 1].year;
  const yearColor = d3.scaleSequential(d3.interpolateRdBu).domain([last, first]);   // early = blue, late = red
  let set = "nino", hover = null;

  const $ = (id) => el.querySelector("#" + id);
  el.querySelectorAll('input[name="nc-set"]').forEach((r) => r.addEventListener("change", () => { set = r.value; build(); }));
  new ResizeObserver(build).observe($("nc-scatter"));
  build();

  function stats(pts) {
    const n = pts.length; if (n < 5) return null;
    const mx = d3.mean(pts, (p) => p.warm), my = d3.mean(pts, (p) => p.nino);
    const sxx = d3.sum(pts, (p) => (p.warm - mx) ** 2), syy = d3.sum(pts, (p) => (p.nino - my) ** 2);
    const sxy = d3.sum(pts, (p) => (p.warm - mx) * (p.nino - my));
    const r = sxy / Math.sqrt(sxx * syy), slope = sxy / sxx, z = Math.atanh(r), se = 1 / Math.sqrt(n - 3);
    return { n, r, slope, intercept: my - slope * mx, lo: Math.tanh(z - 1.96 * se), hi: Math.tanh(z + 1.96 * se) };
  }

  function show(year) {
    hover = year;
    el.querySelectorAll(".nc-bar, .nc-dot").forEach((n) => n.classList.toggle("hl", +n.dataset.year === year));
    const row = rows.find((r) => r.year === year);
    $("nc-hover").textContent = row
      ? `Winter ${row.year}–${String(row.year + 1).slice(2)}: Niño 3.4 ${f2(row.nino)} °C · global-mean SST ${f2(row.warm)} °C above 1850–1879`
      : "Hover a dot to see the year.";
  }

  function build() {
    const sub = set === "nino" ? rows.filter((r) => r.nino >= THRESH) : rows, s = stats(sub);
    if (s) {
      const a = Math.abs(s.r), strength = a < 0.2 ? "weak" : a < 0.4 ? "modest" : "moderate-to-strong";
      $("nc-stat").textContent =
        `r = ${s.r.toFixed(2)} (95% interval ${s.lo.toFixed(2)} to ${s.hi.toFixed(2)}) across ${s.n} winters · ` +
        `a ${strength} ${s.r >= 0 ? "positive" : "negative"} relationship in this run` +
        (s.lo <= 0 && s.hi >= 0 ? "; the interval includes zero, so the data cannot rule out no relationship." : ".");
    } else $("nc-stat").textContent = "Too few winters to compute a correlation.";
    drawScatter(sub, s); show(hover);
  }

  function frame(svgNode, m) {
    const svg = d3.select(svgNode); svg.selectAll("*").remove();
    const W = svgNode.clientWidth, H = svgNode.clientHeight;
    return { svg, g: svg.append("g").attr("transform", `translate(${m.left},${m.top})`), iw: W - m.left - m.right, ih: H - m.top - m.bottom };
  }

  function drawScatter(sub, s) {
    const { g, iw, ih } = frame($("nc-scatter"), {
      top: 24,
      right: 28,
    bottom: 68,
    left: 76
    });
    const x = d3.scaleLinear(d3.extent(rows, (r) => r.warm), [0, iw]).nice();
    const lim = d3.max(rows, (r) => Math.abs(r.nino));
    const y = d3.scaleLinear(set === "nino" ? [0, d3.max(sub, (r) => r.nino)] : [-lim, lim], [ih, 0]).nice();
    g.append("g").attr("class", "nc-axis").attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(6).tickFormat(d3.format("+.1f")).tickSizeOuter(0));
    g.append("g").attr("class", "nc-axis").call(d3.axisLeft(y).ticks(5).tickFormat(d3.format("+.1f")).tickSizeOuter(0));
    
    // Horizontal axis label
    g.append("text")
    .attr("class", "nc-lab")
    .attr("x", iw / 2)
    .attr("y", ih + 55)
    .attr("text-anchor", "middle")
    .text(`Global-mean SST vs ${BASE[0]}–${BASE[1]} (°C)`);

// Vertical axis label
    g.append("text")
    .attr("class", "nc-lab")
    .attr("transform", "rotate(-90)")
    .attr("x", -ih / 2)
    .attr("y", -56)
    .attr("text-anchor", "middle")
    .text("Niño 3.4 (°C)");
    g.selectAll("circle").data(sub).join("circle").attr("class", "nc-dot").attr("data-year", (r) => r.year)
      .attr("cx", (r) => x(r.warm)).attr("cy", (r) => y(r.nino)).attr("r", 6).attr("fill", (r) => yearColor(r.year))
      .attr("opacity", 0.9)
      .on("mouseenter", (_, r) => show(r.year)).on("mouseleave", () => show(null));
    if (s) {
      const [xa, xb] = d3.extent(sub, (r) => r.warm);
      g.append("line").attr("class", "nc-fit").attr("x1", x(xa)).attr("x2", x(xb))
        .attr("y1", y(s.intercept + s.slope * xa)).attr("y2", y(s.intercept + s.slope * xb));
    }
  }
}


function injectStyle() {
  if (document.getElementById("nc-style")) return;

  const s = document.createElement("style");
  s.id = "nc-style";

  s.textContent = `
    /* Overall visualization */
    #nino-corr-viz {
      width: 100%;
      margin: 24px 0;
      line-height: 1.6;
    }

    /* Radio button controls */
    #nino-corr-viz .nc-controls {
      display: flex;
      flex-wrap: wrap;
      gap: 12px 28px;
      margin: 16px 0 20px;
      font-size: 1.05rem;
      align-items: center;
    }

    #nino-corr-viz .nc-controls label {
      display: inline-flex;
      align-items: center;
      gap: 9px;
      cursor: pointer;
    }

    #nino-corr-viz .nc-controls input {
      width: 17px;
      height: 17px;
      accent-color: #356b9a;
      cursor: pointer;
    }

    /* Correlation statistics */
    #nino-corr-viz .nc-stat {
      font-size: 1.1rem;
      font-weight: 600;
      line-height: 1.6;
      margin: 12px 0 22px;
    }

    /* Chart layout */
    #nino-corr-viz .nc-grid {
      display: block;
      width: 100%;
    }

    #nino-corr-viz figure {
      margin: 0;
      width: 100%;
    }

    #nino-corr-viz figcaption {
      font-size: 1rem;
      line-height: 1.5;
      opacity: 0.85;
      margin-bottom: 12px;
      font-weight: 500;
    }

    /* SVG chart */
    #nino-corr-viz svg {
      display: block;
      width: 100%;
      height: clamp(420px, 40vw, 560px);
      overflow: visible;
    }

    /* Axis text */
    #nino-corr-viz svg text {
      fill: currentColor;
      font-size: 14px;
      font-family: inherit;
    }

    #nino-corr-viz .nc-axis .domain,
    #nino-corr-viz .nc-axis .tick line {
      stroke: currentColor;
      opacity: 0.4;
    }

    #nino-corr-viz .nc-axis .tick text {
      font-size: 13px;
    }

    /* Axis titles */
    #nino-corr-viz .nc-lab {
      font-size: 15px;
      font-weight: 500;
    }

    /* Reference lines */
    #nino-corr-viz .nc-zero {
      stroke: currentColor;
      opacity: 0.3;
    }

    #nino-corr-viz .nc-thr {
      stroke: currentColor;
      opacity: 0.25;
      stroke-dasharray: 4 4;
    }

    /* Regression line */
    #nino-corr-viz .nc-fit {
      stroke: currentColor;
      stroke-width: 2.5;
      stroke-dasharray: 7 5;
    }

    /* Scatterplot points */
    #nino-corr-viz .nc-dot,
    #nino-corr-viz .nc-bar {
      cursor: pointer;
      transition: opacity 0.15s ease;
    }

    #nino-corr-viz .nc-dot {
      r: 7;
    }

    #nino-corr-viz .nc-dot.hl {
      stroke: currentColor;
      stroke-width: 2;
      opacity: 1;
    }

    #nino-corr-viz .nc-bar.hl {
      stroke: currentColor;
      stroke-width: 1.5;
      opacity: 1;
    }

    /* Hover information */
    #nino-corr-viz .nc-hover {
      min-height: 1.6em;
      margin: 16px 0 12px;
      font-size: 1rem;
      line-height: 1.6;
      font-weight: 500;
    }

    /* Explanatory text */
    #nino-corr-viz .nc-note {
      font-size: 0.95rem;
      line-height: 1.75;
      opacity: 0.85;
      max-width: 90ch;
      margin-top: 16px;
    }

    /* Smaller screens */
    @media (max-width: 650px) {
      #nino-corr-viz .nc-controls {
        flex-direction: column;
        align-items: flex-start;
        gap: 12px;
      }

      #nino-corr-viz svg {
        height: 420px;
      }

      #nino-corr-viz .nc-stat {
        font-size: 1rem;
      }

      #nino-corr-viz svg text {
        font-size: 12px;
      }
    }
  `;

  document.head.appendChild(s);
}
