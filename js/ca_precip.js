
(() => {
  // ---------- Configuration ----------

  const PRECIP_DATA = "data/ca_precip.json";
  const SST_META = "data/sst_meta.json";
  const SST_DATA = "data/sst_annual.bin";

  const MAP_HEIGHT = 520;

  // Geographic extent: Pacific Ocean and California
  const LON_MIN = -135;
  const LON_MAX = -110;
  const LAT_MIN = 25;
  const LAT_MAX = 50;

  const SST_SCALE = 500;
  const SST_FILL = -32768;

  // Blue (cool) to red (warm)
  const SST_COLOR = (t) => d3.interpolateRdYlBu(1 - t);

  // Purple (low) to green (high)
  const PRECIP_COLOR = d3.interpolatePRGn;

  const $ = (id) => document.getElementById(id);

  let precipData, sstMeta, sstAnnual;
  let california, projection, path;
  let svg, mapWidth;
  let precipCells = [], sstCells = [];
  let playing = null;
  let currentYear = 0;
  let precipColorScale, sstColorScale;

  const tooltip = $("ca-tooltip");

  // ---------- Load datasets and California boundary ----------

  Promise.all([
    fetch(PRECIP_DATA).then(checkResponse),
    fetch(SST_META).then(checkResponse),
    fetch(SST_DATA).then((r) => {
      if (!r.ok) throw new Error("Could not load sst_annual.bin");
      return r.arrayBuffer();
    }),
    fetch("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json")
      .then(checkResponse)
  ])
    .then(([precip, meta, sstBuffer, states]) => {
      precipData = precip;
      sstMeta = meta;
      sstAnnual = new Int16Array(sstBuffer);

      california = topojson.feature(
        states,
        states.objects.states
      ).features.find(
        (f) => f.properties.name === "California"
      );

      if (!california) {
        throw new Error("California boundary not found");
      }

      validateData();
      init();
    })
    .catch((err) => {
      $("ca-note").textContent =
        "Could not load map data: " + err.message;
      console.error(err);
    });

  function checkResponse(response) {
    if (!response.ok) {
      throw new Error(`Request failed: ${response.url}`);
    }
    return response.json();
  }

  // ---------- Validate data ----------

  function validateData() {
    const nx = sstMeta.x.length >> 1;
    const ny = sstMeta.y.length >> 1;
    const expected = sstMeta.global_mean_sst.length * nx * ny;

    if (sstAnnual.length !== expected) {
      throw new Error(
        `SST file size mismatch: expected ${expected} values, ` +
        `received ${sstAnnual.length}`
      );
    }

    if (!precipData.years.length || !sstMeta.global_mean_sst.length) {
      throw new Error("One of the datasets has no years");
    }
  }

  // ---------- Initialization ----------

  function init() {
    svg = d3.select("#ca-svg");

    const slider = $("ca-year");

    slider.min = 0;
    slider.max = precipData.years.length - 1;
    slider.value = precipData.years.length - 1;

    currentYear = precipData.years.length - 1;

    slider.addEventListener("input", () => {
      stop();
      setYear(+slider.value);
    });

    $("ca-play").addEventListener("click", togglePlay);

    // Precipitation scale: same maximum for every winter.
    const allPrecip = precipData.pr.flat().filter(Number.isFinite);
    const maxPrecip = d3.max(allPrecip);

    precipColorScale = d3.scaleSequential(PRECIP_COLOR)
      .domain([0, maxPrecip])
      .clamp(true);

    // SST scale: fixed across years for meaningful comparison.
    sstColorScale = d3.scaleSequential(SST_COLOR)
      .domain([5, 30])
      .clamp(true);

    // Add a second legend for SST.
    const legendContainer = d3.select("#ca-legend-container");

    if ($("ca-sst-legend") === null) {
      legendContainer.append("svg")
        .attr("id", "ca-sst-legend")
        .attr("width", "100%");
    }

    new ResizeObserver(() => {
      drawMap();
      renderLegends();
    }).observe($("ca-map"));

    drawMap();
    render();
  }

  // ---------- Grid cell boundaries ----------

  function getEdges(values) {
    return values.map((v, i) => {
      const previous = values[i - 1];
      const next = values[i + 1];

      const lower = i === 0
        ? v - (next - v) / 2
        : (previous + v) / 2;

      const upper = i === values.length - 1
        ? v + (v - previous) / 2
        : (v + next) / 2;

      return [lower, upper];
    });
  }

  // Convert longitude from [0, 360) to [-180, 180).
  function signedLongitude(lon) {
    return ((lon + 180) % 360 + 360) % 360 - 180;
  }

  // The annual SST file is coarsened 2x2 from the native grid.
  // Each annual cell center is the average of two original centers.
  function getSSTCenters() {
    const x = d3.range(sstMeta.x.length >> 1).map((i) =>
      signedLongitude((sstMeta.x[2 * i] + sstMeta.x[2 * i + 1]) / 2)
    );

    const y = d3.range(sstMeta.y.length >> 1).map((j) =>
      (sstMeta.y[2 * j] + sstMeta.y[2 * j + 1]) / 2
    );

    return { x, y };
  }

  // ---------- Map projection ----------

  function drawMap() {
    if (!precipData || !california || !sstMeta) return;

    const container = $("ca-map");
    mapWidth = container.clientWidth;

    if (mapWidth <= 0) return;

    svg
      .attr("viewBox", `0 0 ${mapWidth} ${MAP_HEIGHT}`)
      .attr("width", "100%")
      .attr("height", "100%");

    svg.selectAll("*").remove();

    const bounds = {
      type: "Polygon",
      coordinates: [[
        [LON_MIN, LAT_MIN],
        [LON_MAX, LAT_MIN],
        [LON_MAX, LAT_MAX],
        [LON_MIN, LAT_MAX],
        [LON_MIN, LAT_MIN]
      ]]
    };

    projection = d3.geoMercator()
      .fitExtent(
        [[12, 12], [mapWidth - 12, MAP_HEIGHT - 12]],
        bounds
      );

    path = d3.geoPath(projection);

    const defs = svg.append("defs");

    // California clipping path for precipitation cells.
    defs.append("clipPath")
      .attr("id", "combined-ca-clip")
      .append("path")
      .datum(california)
      .attr("d", path);

    const g = svg.append("g");

    // ---------- Ocean SST cells: draw first ----------

    const { x: sstLon, y: sstLat } = getSSTCenters();
    const sstLonEdges = getEdges(sstLon);
    const sstLatEdges = getEdges(sstLat);

    const nx = sstLon.length;
    const ny = sstLat.length;

    sstCells = [];

    sstLat.forEach((lat, j) => {
      sstLon.forEach((lon, i) => {
        if (
          lon < LON_MIN - 2 || lon > LON_MAX + 2 ||
          lat < LAT_MIN - 2 || lat > LAT_MAX + 2
        ) return;

        const [lonMin, lonMax] = sstLonEdges[i];
        const [latMin, latMax] = sstLatEdges[j];

        const polygon = {
          type: "Polygon",
          coordinates: [[
            [lonMin, latMin],
            [lonMax, latMin],
            [lonMax, latMax],
            [lonMin, latMax],
            [lonMin, latMin]
          ]]
        };

        sstCells.push({
          i,
          j,
          index: j * nx + i,
          lat,
          lon,
          polygon
        });
      });
    });

    g.append("g")
      .attr("class", "sst-grid")
      .selectAll(".sst-cell")
      .data(sstCells)
      .join("path")
      .attr("class", "sst-cell")
      .attr("d", (d) => path(d.polygon))
      .attr("stroke", "rgba(70, 70, 70, 0.25)")
      .attr("stroke-width", 0.45)
      .on("pointermove", showSSTTooltip)
      .on("pointerleave", hideTooltip);

    // ---------- California precipitation cells ----------

    const precipLatEdges = getEdges(precipData.lat);
    const precipLonEdges = getEdges(precipData.lon);

    precipCells = [];

    precipData.lat.forEach((lat, i) => {
      precipData.lon.forEach((lon, j) => {
        const index = i * precipData.lon.length + j;

        const [latMin, latMax] = precipLatEdges[i];
        const [lonMin, lonMax] = precipLonEdges[j];

        const polygon = {
          type: "Polygon",
          coordinates: [[
            [lonMin, latMin],
            [lonMax, latMin],
            [lonMax, latMax],
            [lonMin, latMax],
            [lonMin, latMin]
          ]]
        };

        precipCells.push({
          index,
          lat,
          lon,
          polygon
        });
      });
    });

    const precipGrid = g.append("g")
      .attr("class", "precip-grid")
      .attr("clip-path", "url(#combined-ca-clip)");

    precipGrid.selectAll(".precip-cell")
      .data(precipCells)
      .join("path")
      .attr("class", "precip-cell")
      .attr("d", (d) => path(d.polygon))
      .attr("stroke", "rgba(70, 70, 70, 0.35)")
      .attr("stroke-width", 0.65)
      .on("pointermove", showPrecipTooltip)
      .on("pointerleave", hideTooltip);

    // California boundary on top of both datasets.
    g.append("path")
      .datum(california)
      .attr("class", "ca-outline")
      .attr("d", path);

    updateColors();
    renderLegends();
  }

  // ---------- Read annual SST values ----------

  function getSSTValue(year, cell) {
    const yearIndex = year - sstMeta.start_year;

    if (
      yearIndex < 0 ||
      yearIndex >= sstMeta.global_mean_sst.length
    ) return NaN;

    const nx = sstMeta.x.length >> 1;
    const ny = sstMeta.y.length >> 1;

    const index =
      (yearIndex * ny * nx) + cell.index;

    const raw = sstAnnual[index];

    return raw === SST_FILL ? NaN : raw / SST_SCALE;
  }

  // ---------- Update cell colors ----------

  function updateColors() {
    if (!svg) return;

    const winterYear = precipData.years[currentYear];

    // Ocean: calendar-year annual mean SST.
    svg.selectAll(".sst-cell")
      .attr("fill", (d) => {
        const value = getSSTValue(winterYear, d);
        return Number.isFinite(value)
          ? sstColorScale(value)
          : "#e5e5e5";
      });

    // Land: December(winterYear) + January/February(winterYear + 1).
    const precipValues = precipData.pr[currentYear];

    svg.selectAll(".precip-cell")
      .attr("fill", (d) => {
        const value = precipValues[d.index];

        return Number.isFinite(value)
          ? precipColorScale(value)
          : "#d9d9d9";
      });
  }

  // ---------- Hover interactions ----------

  function positionTooltip(event) {
    const [x, y] = d3.pointer(event, $("ca-map"));

    tooltip.hidden = false;

    const tooltipWidth = tooltip.offsetWidth;
    const tooltipHeight = tooltip.offsetHeight;

    tooltip.style.left =
      Math.min(x + 12, mapWidth - tooltipWidth - 5) + "px";

    tooltip.style.top =
      Math.max(5, y - tooltipHeight - 12) + "px";
  }

  function showSSTTooltip(event, d) {
    const year = precipData.years[currentYear];
    const value = getSSTValue(year, d);

    if (!Number.isFinite(value)) {
      tooltip.hidden = true;
      return;
    }

    tooltip.innerHTML = `
      <strong>Pacific Ocean</strong><br>
      Grid cell: ${Math.abs(d.lat).toFixed(2)}°N,
      ${Math.abs(d.lon).toFixed(2)}°W<br>
      Annual mean SST, ${year}<br>
      <strong>${value.toFixed(2)} °C</strong>
    `;

    positionTooltip(event);
  }

  function showPrecipTooltip(event, d) {
    const year = precipData.years[currentYear];
    const value = precipData.pr[currentYear][d.index];

    if (!Number.isFinite(value)) {
      tooltip.hidden = true;
      return;
    }

    tooltip.innerHTML = `
      <strong>California</strong><br>
      Grid cell: ${d.lat.toFixed(2)}°N,
      ${Math.abs(d.lon).toFixed(2)}°W<br>
      Winter ${year}–${year + 1}<br>
      <strong>${value.toLocaleString()} mm</strong>
    `;

    positionTooltip(event);
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  // ---------- Year slider and animation ----------

  function setYear(index) {
    currentYear = Math.max(
      0,
      Math.min(precipData.years.length - 1, index)
    );

    $("ca-year").value = currentYear;

    render();
  }

  function togglePlay() {
    if (playing) {
      stop();
      return;
    }

    if (currentYear === precipData.years.length - 1) {
      setYear(0);
    }

    $("ca-play").textContent = "❚❚";

    playing = d3.interval(() => {
      if (currentYear >= precipData.years.length - 1) {
        stop();
        return;
      }

      setYear(currentYear + 1);
    }, 250);
  }

  function stop() {
    if (!playing) return;

    playing.stop();
    playing = null;

    $("ca-play").textContent = "▶";
  }

  // ---------- Render selected year ----------

  function render() {
    if (!precipData || !sstAnnual) return;

    const year = precipData.years[currentYear];
    const values = precipData.pr[currentYear];

    updateColors();

    $("ca-year-label").textContent = `${year}–${year + 1}`;

    // Area-weighted average California precipitation.
    const valid = precipCells.map((d) => ({
      value: values[d.index],
      weight: Math.cos(d.lat * Math.PI / 180)
    })).filter((d) => Number.isFinite(d.value));

    const totalWeight = d3.sum(valid, (d) => d.weight);

    const mean = totalWeight > 0
      ? d3.sum(valid, (d) => d.value * d.weight) / totalWeight
      : NaN;

    $("ca-summary").textContent = Number.isFinite(mean)
      ? `Mean California precipitation: ${mean.toFixed(1)} mm`
      : "Mean precipitation unavailable";

    $("ca-precip-subtitle").textContent =
      `Annual-mean Pacific SST (${year}) and California winter precipitation (${year}–${year + 1})`;

    $("ca-note").textContent =
      "Pacific colors show annual-mean sea-surface temperature (°C) for the selected calendar year. " +
      "California colors show total December–February precipitation (mm), beginning in that year. " +
      "The two datasets use different native grid resolutions.";
  }

  // ---------- Legends ----------

  function drawLegend(selector, colorScale, title, ticks, formatter) {
    const legend = d3.select(selector);
    const container = $(selector.slice(1)).parentElement;
    const width = Math.max(150, container.clientWidth);

    const height = 55;

    legend
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("width", "100%")
      .attr("height", height);

    legend.selectAll("*").remove();

    const gradientId = selector.slice(1) + "-gradient";

    const gradient = legend.append("defs")
      .append("linearGradient")
      .attr("id", gradientId);

    d3.range(0, 1.01, 0.1).forEach((t) => {
      const domain = colorScale.domain();
      const value = domain[0] + t * (domain[1] - domain[0]);

      gradient.append("stop")
        .attr("offset", `${t * 100}%`)
        .attr("stop-color", colorScale(value));
    });

    legend.append("rect")
      .attr("width", width)
      .attr("height", 12)
      .attr("rx", 3)
      .attr("fill", `url(#${gradientId})`);

    const x = d3.scaleLinear()
      .domain(colorScale.domain())
      .range([0, width]);

    legend.selectAll(".legend-label")
      .data(ticks)
      .join("text")
      .attr("class", "legend-label")
      .attr("x", (d) => x(d))
      .attr("y", 27)
      .attr("text-anchor", (d, i) =>
        i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"
      )
      .text(formatter);

    legend.append("text")
      .attr("x", width / 2)
      .attr("y", 45)
      .attr("text-anchor", "middle")
      .text(title);
  }

  function renderLegends() {
    if (!precipColorScale || !sstColorScale) return;

    const precipMax = precipColorScale.domain()[1];

    drawLegend(
      "#ca-legend",
      precipColorScale,
      "Winter precipitation (mm)",
      [0, precipMax / 4, precipMax / 2, precipMax * 3 / 4, precipMax],
      (d) => `${Math.round(d)}`
    );

    drawLegend(
      "#ca-sst-legend",
      sstColorScale,
      "Annual mean sea-surface temperature (°C)",
      [5, 10, 15, 20, 25, 30],
      (d) => `${d}°`
    );
  }
})();
