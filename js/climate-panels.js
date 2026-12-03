
/*
 * El Niño vs. rainfall scatterplot.
 * Usage:
 * initClimatePanels(
 *   document.querySelector("#precip-viz"),
 *   await d3.json("data/extras.json")
 * );
 *
 * Needs D3 v7 and css/climate-panels.css.
 */

const COLD = "#2b6a99";
const HOT = "#c8321f";

const fmt = (v, d = 1, sign = false) =>
  v == null || !isFinite(v)
    ? "n/a"
    : (sign && v > 0 ? "+" : "") + v.toFixed(d);

function ols(pts) {
  const mx = d3.mean(pts, d => d[0]);
  const my = d3.mean(pts, d => d[1]);

  let sxx = 0;
  let sxy = 0;
  let syy = 0;

  pts.forEach(([x, y]) => {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    syy += (y - my) ** 2;
  });

  const b = sxy / sxx;

  return {
    b,
    a: my - b * mx,
    r: sxy / Math.sqrt(sxx * syy)
  };
}

export function initClimatePanels(container, data) {
  if (!data?.nino34?.djf || !data?.san_diego?.pr_djf) {
    const msg =
      "data/extras.json is missing the winter series (nino34.djf, san_diego.pr_djf). " +
      "Re-run the updated export_climate_extras.py and copy the new data/extras.json into this site's data folder.";

    const sp = container.querySelector("span");
    if (sp) sp.textContent = msg;

    throw new Error(msg);
  }

  const sd = data.san_diego;
  const years = sd.years;

  const kelvin =
    d3.mean(sd.tos_annual.filter(v => v != null)) > 200;

  const rows = years.map((y, i) => ({
    year: y,
    tas: sd.tas_annual[i],
    tos:
      sd.tos_annual[i] == null
        ? null
        : sd.tos_annual[i] - (kelvin ? 273.15 : 0),
    nino: data.nino34.djf[i],
    rain: sd.pr_djf[i]
  }));

  container.querySelector("span")?.remove();
  container.classList.add("cp");

  let lastW = 0;

  function draw() {
    const W = Math.max(
      320,
      Math.round(container.clientWidth)
    );

    lastW = W;
    container.innerHTML = "";

    const root = d3.select(container);

    const pts = rows.filter(
      d =>
        d.nino != null &&
        d.rain != null &&
        isFinite(d.nino) &&
        isFinite(d.rain)
    );

    if (pts.length < 2) {
      root.append("p")
        .text("Not enough data to create the scatterplot.");
      return;
    }

    let selectedYear = null;

    // Large outer box
    const sc = root.append("div")
      .attr("class", "cp-chart-box");

    sc.append("h3")
      .attr("class", "cp-chart-title")
      .text("Do El Niño winters bring more rain?");

    const fit = ols(
      pts.map(d => [d.nino, d.rain])
    );

    sc.append("p")
      .attr("class", "cp-sub")
      .text(
        `Each dot is one San Diego winter in the model. Correlation r = ${fit.r.toFixed(2)} across ${pts.length} winters.`
      );

    const readout = sc.append("p")
      .attr("class", "cp-readout")
      .text("Hover over a dot to explore a winter. Click a dot to select it.");

    const sw = Math.min(W, 750);
    const sh = Math.round(sw * 0.70);

    const s = {
      t: 20,
      r: 20,
      b: 65,
      l: 75
    };

    const tooltip = sc.append("div")
      .attr("class", "cp-tooltip")
      .style("opacity", 0);

    const ssvg = sc.append("svg")
      .attr("viewBox", `0 0 ${sw} ${sh}`)
      .attr("width", "100%")
      .style("max-width", sw + "px")
      .style("display", "block")
      .attr("role", "img")
      .attr(
        "aria-label",
        "Interactive scatterplot of winter Niño 3.4 against winter rainfall"
      );

    // Small white box behind the SVG plot
    ssvg.insert("rect", ":first-child")
      .attr("class", "cp-plot-bg")
      .attr("x", 0)
      .attr("y", 0)
      .attr("width", sw)
      .attr("height", sh)
      .attr("rx", 8);

    const xs = d3.scaleLinear()
      .domain(d3.extent(pts, d => d.nino))
      .nice()
      .range([s.l, sw - s.r]);

    const ys = d3.scaleLinear()
      .domain([0, d3.max(pts, d => d.rain)])
      .nice()
      .range([sh - s.b, s.t]);

    const col = d3.scaleLinear()
      .domain([1850, 2014])
      .range([COLD, HOT]);

    const xAxis = ssvg.append("g")
      .attr("class", "cp-x-axis")
      .attr("transform", `translate(0,${sh - s.b})`)
      .call(
        d3.axisBottom(xs)
          .ticks(6)
          .tickSizeOuter(0)
      );

    xAxis.selectAll(".tick")
      .classed("tick", false)
      .classed("cp-axis-tick", true);

    const yAxis = ssvg.append("g")
      .attr("class", "cp-y-axis")
      .attr("transform", `translate(${s.l},0)`)
      .call(
        d3.axisLeft(ys)
          .ticks(5)
          .tickSizeOuter(0)
      );

    yAxis.selectAll(".tick")
      .classed("tick", false)
      .classed("cp-axis-tick", true);

    ssvg.append("text")
      .attr("class", "cp-axis-label")
      .attr("x", (s.l + sw - s.r) / 2)
      .attr("y", sh - 8)
      .attr("text-anchor", "middle")
      .text("Winter Niño 3.4 anomaly (°C)");

    ssvg.append("text")
      .attr("class", "cp-axis-label")
      .attr(
        "transform",
        `translate(17,${(s.t + sh - s.b) / 2}) rotate(-90)`
      )
      .attr("text-anchor", "middle")
      .text("Winter rainfall (mm/day)");

    // Regression line
    const [x0, x1] = xs.domain();

    ssvg.append("line")
      .attr("class", "cp-fit")
      .attr("x1", xs(x0))
      .attr("x2", xs(x1))
      .attr("y1", ys(fit.a + fit.b * x0))
      .attr("y2", ys(fit.a + fit.b * x1));

    // Scatterplot points
    const points = ssvg.selectAll(".cp-point")
      .data(pts)
      .join("circle")
      .attr("class", "cp-point")
      .attr("cx", d => xs(d.nino))
      .attr("cy", d => ys(d.rain))
      .attr("r", 4)
      .attr("fill", d => col(d.year))
      .attr("opacity", 0.8)
      .attr("tabindex", 0)
      .attr("role", "button")
      .attr(
        "aria-label",
        d => `${d.year}: Niño ${fmt(d.nino, 2, true)}, rainfall ${fmt(d.rain, 2)} mm/day`
      )
      .style("cursor", "pointer");

    function pointText(d) {
      return `${d.year}  |  Niño 3.4: ${fmt(d.nino, 2, true)} °C  |  Rainfall: ${fmt(d.rain, 2)} mm/day`;
    }

    // Hover tooltip
    function showTooltip(event, d) {
      const [px, py] = d3.pointer(event, sc.node());

      tooltip
        .style("opacity", 1)
        .style("left", `${px + 14}px`)
        .style("top", `${py + 14}px`)
        .html(
          `<strong>${d.year}</strong><br>
           Niño 3.4: ${fmt(d.nino, 2, true)} °C<br>
           Rainfall: ${fmt(d.rain, 2)} mm/day`
        );

      readout.text(pointText(d));
    }

    // Click to select or deselect a point
    function selectPoint(event, d) {
      event.stopPropagation();

      selectedYear =
        selectedYear === d.year ? null : d.year;

      points
        .classed("is-selected", p => p.year === selectedYear)
        .attr("r", p => p.year === selectedYear ? 8 : 4)
        .attr("opacity", p => p.year === selectedYear ? 1 : 0.8);

      if (selectedYear === null) {
        readout.text(
          "Selection cleared. Hover over a dot to explore another winter."
        );
        tooltip.style("opacity", 0);
      } else {
        readout.text("Selected: " + pointText(d));
        tooltip.style("opacity", 0);
      }
    }

    points
      .on("pointerenter", function(event, d) {
        d3.select(this)
          .raise()
          .transition()
          .duration(120)
          .attr("r", 8)
          .attr("opacity", 1);

        showTooltip(event, d);
      })
      .on("pointermove", function(event, d) {
        showTooltip(event, d);
      })
      .on("pointerleave", function() {
        const point = d3.select(this);
        const d = point.datum();

        point
          .transition()
          .duration(120)
          .attr("r", d.year === selectedYear ? 8 : 4)
          .attr("opacity", d.year === selectedYear ? 1 : 0.8);

        tooltip.style("opacity", 0);

        if (selectedYear === null) {
          readout.text(
            "Hover over a dot to explore a winter. Click a dot to select it."
          );
        }
      })
      .on("click", selectPoint)
      .on("keydown", function(event, d) {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectPoint(event, d);
        }
      });

    // Year color legend
    const lg = ssvg.append("g")
      .attr(
        "transform",
        `translate(${sw - s.r - 110},${s.t + 4})`
      );

    const gid = `cp-grad-${Math.random().toString(36).slice(2)}`;

    const grad = ssvg.append("defs")
      .append("linearGradient")
      .attr("id", gid);

    grad.append("stop")
      .attr("offset", 0)
      .attr("stop-color", COLD);

    grad.append("stop")
      .attr("offset", 1)
      .attr("stop-color", HOT);

    lg.append("rect")
      .attr("width", 100)
      .attr("height", 8)
      .attr("fill", `url(#${gid})`);

    lg.append("text")
      .attr("y", 22)
      .text("1850");

    lg.append("text")
      .attr("x", 100)
      .attr("y", 22)
      .attr("text-anchor", "end")
      .text("2014");

    // Source note inside the large outer box
    sc.append("p")
      .attr("class", "note")
      .text(
        "Model output (MIROC6, one run, nearest grid cell). El Niño anomalies are detrended, and the model's El Niño years don't match real events."
      );
  }

  draw();

  new ResizeObserver(() => {
    if (Math.round(container.clientWidth) !== lastW) {
      draw();
    }
  }).observe(container);
}
