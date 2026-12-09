/*
 * Sections 02 "More water in the air" and 03 "More rain", as sticky scrollytelling
 * (layout, active step, dots: js/sticky-steps.js). Every visual sizes itself from its container's
 * clientWidth / clientHeight and redraws on resize; the sticky visual changes on each step's "step:enter".
 *
 * Every number shown on the page comes from data/water_cycle.json, written by
 *   python3 data-prep/water_cycle.py export CACHE_DIR
 * (MIROC6 historical r5i1p1f1, global annual means, 1850–2014).
 *
 *   initWaterCycle({ oceanSky: <section#ocean-sky>, warmWet: <section#warm-wet> })
 */
const d3 = window.d3;

// One colour per variable, used everywhere in both sections
const VARS = [
  { k: "sst", name: "Ocean temperature", unit: "°C", dp: 2, color: "#c8321f" },
  { k: "evspsbl", name: "Evaporation", unit: "%", dp: 2, color: "#a86200" },
  { k: "prw", name: "Water vapor", unit: "%", dp: 2, color: "#6a4fb3" },
  { k: "pr", name: "Rain", unit: "%", dp: 2, color: "#1f7a8c" },
];
const BYK = Object.fromEntries(VARS.map((v) => [v.k, v]));
const PLAIN = { evspsbl: "Evaporation", prw: "Water Vapor", pr: "Rain" };
// Diverging cool -> warm ramp, the site's --div-* palette
const DIV = ["#104f78", "#5d9fc2", "#f4f5f2", "#df806c", "#c8321f"];
// Ocean temperature along the Section 02 line (no white middle, so the line stays visible)
const TEMP_RAMP = d3.interpolateRgbBasis(["#2b6a99", "#7b5aa6", "#c8321f"]);

// Section 03 illustration: how much it changes from 0 to the slider's maximum (exaggerated, "not to scale")
const GROW = { cloud: 0.25 };                    // cloud up to 25% bigger
const DROPS = { min: 12, max: 30 };              // raindrops: 12 in a normal year, 30 at the maximum
const PARTS = { rise: [15, 45], vapor: [10, 60] };   // rising water droplets; vapor dots in the air

const MINUS = "−";
const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const signed = (v, dp) => (v < 0 ? MINUS : "+") + Math.abs(v).toFixed(dp);
const fmtGuess = (g) => (Number.isInteger(g) ? g.toFixed(0) : g.toFixed(1)) + "%";
const pctTick = (d) => (d > 0 ? "+" : d < 0 ? MINUS : "") + Math.abs(d) + "%";
const clampYear = (y) => Math.max(1850, Math.min(2014, Math.round(y)));

/** Centred n-year mean; near the ends the window shrinks to the years that exist. */
function rolling(arr, n) {
  const before = Math.floor(n / 2), after = n - before - 1;   // n = 10: 5 years before, 4 after
  return arr.map((_, i) => d3.mean(arr.slice(Math.max(0, i - before), Math.min(arr.length, i + after + 1))));
}

/** [lo, hi] covering every value, padded, including 0; optionally rounded out to clean ticks. */
function fitDomain(values, pad = 0.12, nice = true) {
  const [a, b] = d3.extent(values), p = (b - a) * pad;
  const dom = [Math.min(a - p, 0), Math.max(b + p, 0)];
  return nice ? d3.scaleLinear().domain(dom).nice(4).domain() : dom;
}

/** Height left for a chart in its sticky container: the container's inner height (one screen under the nav,
 *  minus its top/bottom padding) minus the legend, key and gaps around the chart. 0 when it isn't in one. */
function heightInSticky(el) {
  const host = el.closest(".sticky-visual");
  if (!host || !host.clientHeight) return 0;
  const cs = getComputedStyle(host), gap = parseFloat(cs.rowGap) || 0;
  const others = [...host.children].filter((c) => c !== el && getComputedStyle(c).display !== "none");
  return Math.floor(host.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
    - others.reduce((sum, c) => sum + c.offsetHeight + gap, 0));
}

/** Container size; falls back to a sensible height when the container has none (narrow screens). */
function boxSize(el, fallbackH) {
  const W = el.clientWidth, h = el.clientHeight;
  return { W, H: h > 40 ? h : fallbackH(W) };
}

/** One floating tooltip shared by every chart in both sections. */
function makeTip() {
  const el = document.createElement("div");
  el.className = "wc-tip";
  el.hidden = true;
  document.body.appendChild(el);
  // The tip is fixed to the screen, so it would drift away from its point on scroll (touch especially)
  window.addEventListener("scroll", () => { el.hidden = true; }, { passive: true });
  return {
    show(html, ev) {
      el.innerHTML = html;
      el.hidden = false;
      const r = el.getBoundingClientRect();
      let x = ev.clientX + 16, y = ev.clientY + 16;
      if (x + r.width > window.innerWidth - 8) x = ev.clientX - r.width - 16;
      if (y + r.height > window.innerHeight - 8) y = ev.clientY - r.height - 16;
      el.style.left = Math.max(8, x) + "px";
      el.style.top = Math.max(8, y) + "px";
    },
    hide() { el.hidden = true; },
  };
}

/** Re-render when the element's size changes (zoom, rotation, window resize). */
function onResize(el, fn) {
  let w = el.clientWidth, h = el.clientHeight;
  new ResizeObserver(() => {
    const nw = el.clientWidth, nh = el.clientHeight;
    if (Math.abs(nw - w) > 1 || Math.abs(nh - h) > 1) { w = nw; h = nh; fn(); }
  }).observe(el);
}

/** Run fn once, the first time el is at least half on screen (narrow-screen copies of the visuals). */
function whenVisible(el, fn, threshold = 0.5) {
  const io = new IntersectionObserver((es) => {
    if (es.some((e) => e.isIntersecting)) { io.disconnect(); fn(); }
  }, { threshold });
  io.observe(el);
}

/** Hover helpers: mouse hides on leave; touch keeps the tip until a tap elsewhere. */
function bindHover(sel, move, leave) {
  sel.on("pointermove pointerdown", move)
    .on("pointerleave", (ev) => { if (ev.pointerType === "mouse") leave(); });
}

function tipRow(name, color, value) {
  return `<span class="wc-tip-row"><i style="background:${color}"></i>${name}<b>${value}</b></span>`;
}

// A simple cloud outline in a ~100 × 62 box, centred near (50, 39)
const CLOUD = "M25,60 H80 A15,15 0 0 0 80,30 A20,20 0 0 0 45,18 A16,16 0 0 0 18,35 A13,13 0 0 0 25,60 Z";
const CLOUD_CX = 50, CLOUD_CY = 39;
const cloudAt = (x, y, s) => `translate(${x},${y}) scale(${s}) translate(${-CLOUD_CX},${-CLOUD_CY})`;

// ---------------------------------------------------------------------------
// Section 02: three steps beside one sticky chart (narrow screens: each step has its own copy)
//   02-1 guess (axes + a live "Your guess" line) -> 02-2 the answer (the line draws in)
//   -> 02-3 the late rise (the late-years band and the red end of the line are highlighted)
// ---------------------------------------------------------------------------
function initOceanSky(root, data, tip) {
  const actual = +data.summary.prw.long_term_pct.toFixed(1);   // shown as "3.8%"
  const slider = root.querySelector(".wc-guess-input");
  const out = root.querySelector(".wc-guess-out");
  const btn = root.querySelector(".wc-reveal-btn");
  const answer = root.querySelector(".wc-answer");
  const verdictEl = root.querySelector(".wc-verdict");
  const range = [+slider.min, +slider.max];

  // One chart object per place the chart appears; hidden copies (display: none) simply don't draw
  const charts = [...root.querySelectorAll(".wc-vapor-chart")].map((el) => {
    const c = vaporLine(el, data, tip, actual, range, { highlight: el.dataset.highlight === "always" });
    c.main = el.hasAttribute("data-main");
    c.render();
    onResize(el, c.render);
    return c;
  });
  const main = charts.find((c) => c.main);

  let guess = +slider.value, revealed = false, guessed = false;   // the guess is kept only in memory
  const showGuess = () => {
    out.textContent = fmtGuess(guess);
    slider.setAttribute("aria-valuetext", fmtGuess(guess));
    // colored track fill up to the thumb (CSS reads --fill)
    slider.style.setProperty("--fill", `${((guess - range[0]) / (range[1] - range[0])) * 100}%`);
    charts.forEach((c) => c.setGuess(guess, true));
  };
  // The thumb pulses until the reader first touches it; Reveal stays inactive until then.
  // Any touch counts as a guess, so keeping the starting value is a guess too.
  const touch = () => {
    slider.classList.remove("is-untouched");
    if (revealed) return;
    guessed = true;
    btn.disabled = false;
  };
  ["pointerdown", "keydown", "touchstart"].forEach((t) => slider.addEventListener(t, touch, { passive: true }));
  slider.addEventListener("input", () => {
    touch();
    guess = +slider.value;
    showGuess();
  });
  showGuess();
  const guessedEl = root.querySelector(".wc-guessed");

  // The answer (step 2), filled in now and faded in on Reveal
  root.querySelector(".wc-big").textContent = `+${actual.toFixed(1)}% more water in the air`;
  const wa = data.water_amount, lakeEl = root.querySelector(".wc-lake");
  if (wa?.lake?.times > 0) {
    const t = wa.lake.times, km3 = d3.format(",")(Math.round(wa.extra_km3 / 10) * 10);
    lakeEl.textContent = t < 1.5
      ? `That extra water, about ${km3} km³ if it were all liquid, is about as much as all the water in ${wa.lake.name}.`
      : `That extra water, about ${km3} km³ if it were all liquid, is about ${Math.round(t)} times the water in ${wa.lake.name}.`;
    lakeEl.hidden = false;
  }

  /** Show the answer. Without a guess (the reader scrolled on without touching the slider): no feedback, no guess line. */
  function reveal() {
    if (revealed) return;
    revealed = true;
    if (guessed) {
      const diff = guess - actual;
      guessedEl.textContent = `You guessed ${fmtGuess(guess)}.`;
      verdictEl.textContent = Math.abs(diff) <= 1 ? "Close! You were within 1 point."
        : diff > 0 ? `Too high: you guessed ${Math.abs(diff).toFixed(1)} points more.`
        : `Too low: you guessed ${Math.abs(diff).toFixed(1)} points less.`;
    }
    guessedEl.hidden = verdictEl.hidden = !guessed;
    slider.disabled = true;
    btn.disabled = false;
    btn.textContent = "Try again";
    answer.classList.add("is-shown");
    root.classList.add("is-revealed");
    charts.forEach((c) => { c.setGuess(guess, guessed); c.reveal(); });
  }
  /** "Try again": back to the guess state (empty chart, live guess line, answer hidden). */
  function reset() {
    revealed = false;
    guessed = true;   // the slider still holds their last guess
    slider.disabled = false;
    btn.textContent = "Reveal";
    guessedEl.hidden = verdictEl.hidden = true;
    answer.classList.remove("is-shown");
    root.classList.remove("is-revealed");
    charts.forEach((c) => c.reset());
    showGuess();
    slider.focus({ preventScroll: true });
  }
  btn.addEventListener("click", () => {
    if (revealed) return reset();
    reveal();
    root.querySelector("[data-step='02-2']")
      .scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "center" });
  });

  // Steps: anything past the guess shows the answer (also when the reader jumps ahead to Section 03)
  document.addEventListener("step:enter", (ev) => {
    const id = ev.detail.id || "";
    if (!revealed && id !== "02-1" && /^0[23]-/.test(id)) reveal();   // keeps the reader's guess if they made one
    if (id.startsWith("02-")) main?.setHighlight(id === "02-3");
  });
}

let chartId = 0;   // unique ids for gradients / clip paths when a chart appears more than once

function vaporLine(el, data, tip, actual, [gMin, gMax], { highlight: always = false } = {}) {
  const uid = ++chartId;
  const years = data.years, y0 = years[0];
  const vals = data.prw.anom, sstVals = data.sst.anom;
  const smooth = rolling(vals, 10), sstSmooth = rolling(sstVals, 10);
  const [tLo, tHi] = d3.extent(sstSmooth);
  const tColor = (v) => TEMP_RAMP((v - tLo) / (tHi - tLo));
  const LATE = 1980;   // the late rise, highlighted in step 02-3
  // Before Reveal the axis covers the whole slider range (it gives nothing away);
  // after, it fits the data and the reader's guess so both stay visible.
  const preDomain = [gMin - (gMax - gMin) * 0.1, gMax];
  let guess = gMin, showGuess = true, highlight = always;
  let revealed = false, drawn = false, playing = false, svgSel = null, geo = null;

  // Legend (HTML, above the chart): gradient from the coolest to the warmest 10-year average
  const legend = el.parentElement.querySelector(".wc-legend");
  if (legend) {
    legend.innerHTML = `<span class="wc-legend-title">Line color = ocean temperature</span>
      <span class="wc-legend-bar"><span>${signed(tLo, 1)} °C</span><i></i><span>${signed(tHi, 1)} °C</span></span>`;
    legend.querySelector("i").style.background =
      `linear-gradient(to right, ${d3.range(0, 1.01, 0.25).map((t) => TEMP_RAMP(t)).join(", ")})`;
  }

  /** Draw the chart. animate: play the Reveal (axis rescales, line draws in, notes fade in). */
  function render(animate = false) {
    const box = boxSize(el, (w) => (w < 560 ? 330 : 380)), fitH = heightInSticky(el);
    const W = box.W, H = fitH > 120 ? Math.min(fitH, box.H) : box.H;   // in the sticky visual: its set height, never more than the screen has room for
    if (!W) return;
    if (playing && !animate) { playing = false; drawn = true; }   // resized mid-animation: jump to the end
    const play = animate && !reduceMotion();
    if (animate && !play) drawn = true;
    const narrow = W < 560;
    const m = { t: 34, r: narrow ? 14 : 124, b: 52, l: 72 };   // bottom / left leave room for the axis titles

    d3.select(el).selectAll("*").remove();
    const svg = svgSel = d3.select(el).append("svg").attr("class", "wc-svg").attr("width", W).attr("height", H)
      .attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").classed("is-highlight", highlight)
      .attr("aria-label", revealed
        ? `Line chart, 1850 to 2014: the air holds more water as the ocean warms. It shows the % change in water vapor ` +
          `compared with the 1850s, as a 10-year average. It rises faster after ${LATE}, to ` +
          `${actual.toFixed(1)}% above the 1850s by 1985–2014.` + (showGuess ? ` Your guess, ${fmtGuess(guess)}, is a dashed line.` : "")
        : "Empty chart, 1850 to 2014: the air holds more water as the ocean warms. % change in water vapor compared " +
          "with the 1850s, as a 10-year average. A dashed line shows your guess.");

    // Title and subtitle above the plot. Where they don't fit beside the axis (narrow charts) they start at
    // the chart's left edge, and the subtitle breaks into two lines at the "·". The plot starts below them.
    const title = svg.append("text").attr("class", "wc-chart-label").attr("x", m.l).attr("y", 16)
      .text("The air holds more water as the ocean warms");
    const sub = svg.append("text").attr("class", "wc-chart-sub").attr("x", m.l).attr("y", 34)
      .text("% change in water vapor compared with the 1850s · 10-year average");
    const hx = title.node().getComputedTextLength() > W - m.l - 4 || sub.node().getComputedTextLength() > W - m.l - 4 ? 0 : m.l;
    title.attr("x", hx);
    sub.attr("x", hx);
    let subLast = 34;
    if (sub.node().getComputedTextLength() > W - hx - 4) {
      sub.text(null);
      sub.append("tspan").attr("x", hx).text("% change in water vapor compared with the 1850s");
      sub.append("tspan").attr("x", hx).attr("dy", 16).text("10-year average");
      subLast += 16;
    }
    m.t = subLast + 18;

    const x = d3.scaleLinear([1850, 2014], [m.l, W - m.r]);
    // After Reveal: fitted to the data with a little room (about −3% to +8.6%), stretched only to keep a guess in view
    const postDomain = fitDomain(showGuess ? [...vals, guess] : vals, 0.03, false);
    const y = d3.scaleLinear(revealed ? postDomain : preDomain, [H - m.b, m.t]);
    const yFrom = d3.scaleLinear(preDomain, [H - m.b, m.t]);
    const plotW = W - m.l - m.r;
    geo = { x, y, m, W, H };

    const gid = `wc-grad-vapor-${uid}`, cid = `wc-clip-vapor-${uid}`;
    const grad = svg.append("defs").append("linearGradient").attr("id", gid)
      .attr("gradientUnits", "userSpaceOnUse").attr("x1", x(1850)).attr("x2", x(2014)).attr("y1", 0).attr("y2", 0);
    sstSmooth.forEach((v, j) => grad.append("stop").attr("offset", j / (years.length - 1)).attr("stop-color", tColor(v)));
    const clip = svg.append("clipPath").attr("id", cid).append("rect")
      .attr("x", m.l - 4).attr("y", 0).attr("height", H).attr("width", drawn ? plotW + 8 : 0);

    // Step 3: a light band behind the years after the speed-up (only once the answer is out: it hints at the shape)
    if (revealed) svg.append("rect").attr("class", "wc-late-band").attr("x", x(LATE)).attr("width", x(2014) - x(LATE))
      .attr("y", m.t).attr("height", H - m.t - m.b);
    const yAxis = (s) => d3.axisLeft(s).ticks(H < 300 ? 4 : 5).tickSize(-plotW).tickPadding(8).tickFormat(pctTick);
    const gy = svg.append("g").attr("class", "wc-axis wc-grid").attr("transform", `translate(${m.l},0)`)
      .call(yAxis(play ? yFrom : y)).call((g) => g.select(".domain").remove());
    const zero = svg.append("line").attr("class", "wc-zero").attr("x1", m.l).attr("x2", W - m.r)
      .attr("y1", (play ? yFrom : y)(0)).attr("y2", (play ? yFrom : y)(0));
    svg.append("g").attr("class", "wc-axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(narrow ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));
    // Axis titles: x under the years, y turned sideways along the left edge
    svg.append("text").attr("class", "wc-axis-title").attr("x", m.l + plotW / 2).attr("y", H - 8)
      .attr("text-anchor", "middle").text("Year");
    svg.append("text").attr("class", "wc-axis-title").attr("text-anchor", "middle")
      .attr("transform", `translate(14,${m.t + (H - m.t - m.b) / 2}) rotate(-90)`).text("Change in water vapor (%)");

    const g = svg.append("g").attr("clip-path", `url(#${cid})`);
    if (revealed) {
      const line = d3.line().x((_, j) => x(years[j])).y((d) => y(d));
      const lateLine = d3.line().x((_, j) => x(years[j + LATE - y0])).y((d) => y(d));
      g.append("path").attr("class", "wc-smooth").attr("stroke", `url(#${gid})`).attr("d", line(smooth));
      g.append("path").attr("class", "wc-smooth-late").attr("stroke", `url(#${gid})`)
        .attr("d", lateLine(smooth.slice(LATE - y0)));
    }

    // The reader's guess: a dashed line that follows the slider, and stays after Reveal
    const gl = svg.append("g").attr("class", "wc-guess-mark").attr("display", showGuess ? null : "none")
      .attr("transform", `translate(0,${(play ? yFrom : y)(guess)})`);
    gl.append("line").attr("x1", m.l).attr("x2", W - m.r);
    // Its label rides on the line (the group moves, so the label moves with it); placed once the notes are in
    const gText = gl.append("text").text(`Your guess: ${fmtGuess(guess)}`);

    // Before Reveal: a faint hint in the middle of the empty chart (moved off the guess line when they meet)
    if (!revealed) {
      svg.append("text").attr("class", "wc-hint").attr("x", m.l + plotW / 2).attr("text-anchor", "middle")
        .text("Drag the slider to place your guess.");
      geo.hintY = m.t + (H - m.t - m.b) / 2;
      placeHint();
    }

    // Notes, shown once the line is in: the 1985–2014 average
    const ann = svg.append("g").attr("class", "wc-ann").attr("opacity", drawn ? 1 : 0);
    if (revealed) {
      const yv = y(actual);
      ann.append("line").attr("class", "wc-avg").attr("x1", x(1985)).attr("x2", x(2014)).attr("y1", yv).attr("y2", yv);
      const big = `+${actual.toFixed(1)}% today`;
      if (!narrow) {
        const t = ann.append("text").attr("x", x(2014) + 8).attr("y", yv + 5);
        t.append("tspan").attr("class", "wc-ann-big").text(big);
        t.append("tspan").attr("x", x(2014) + 8).attr("dy", "1.35em").text("1985–2014 average");
      } else {
        ann.append("line").attr("class", "wc-leader").attr("x1", x(2014) - 2).attr("x2", x(2014) - 2)
          .attr("y1", m.t + 22).attr("y2", yv - 3);
        const t = ann.append("text").attr("x", x(2014)).attr("y", m.t + 2).attr("text-anchor", "end");
        t.append("tspan").attr("class", "wc-ann-big").text(big);
        t.append("tspan").attr("x", x(2014)).attr("dy", "1.2em").text("1985–2014 average");
      }

      // The gap between the guess and the answer: a plain bracket at the right edge (wide: just right of the plot)
      if (showGuess) {
        const y1 = y(guess), xb = narrow ? x(2014) - 10 : x(2014) + 3;
        const gap = ann.insert("g", ":first-child").attr("class", "wc-gap");   // under the labels (their halo covers it)
        if (Math.abs(y1 - yv) > 6) {
          const tick = narrow ? 6 : -5;
          gap.append("path").attr("d", `M${xb + tick},${y1} H${xb} V${yv} H${xb + tick}`);
        }
      }
    }
    placeGuessLabel(gText);
    // Labels in the right margin never run past the chart's edge (shifted left into the plot if they would)
    for (const t of ann.selectAll("text").nodes()) {
      const over = t.getBBox().x + t.getBBox().width - (W - 4);
      if (over > 0) d3.select(t).attr("transform", `translate(${-over},0)`);
    }

    // Hover (only once the line is there, so it can't give the answer away)
    if (revealed && (drawn || play)) {
      const hov = svg.append("g").attr("class", "wc-hover").style("display", "none");
      hov.append("line").attr("class", "wc-rule").attr("y1", m.t).attr("y2", H - m.b);
      const dot = hov.append("circle").attr("r", 5);
      const overlay = svg.append("rect").attr("class", "wc-overlay")
        .attr("x", m.l).attr("y", m.t).attr("width", plotW).attr("height", H - m.t - m.b);
      bindHover(overlay, (ev) => {
        const yr = clampYear(x.invert(d3.pointer(ev, svg.node())[0])), j = yr - y0;
        hov.style("display", null);
        hov.select(".wc-rule").attr("x1", x(yr)).attr("x2", x(yr));
        dot.attr("cx", x(yr)).attr("cy", y(smooth[j])).attr("fill", tColor(sstSmooth[j]));
        tip.show(`<strong>${yr}</strong><span class="wc-tip-sub">change since the 1850s</span>` +
          tipRow("Water in the air", BYK.prw.color, signed(vals[j], 1) + "%") +
          tipRow("Ocean temperature", BYK.sst.color, signed(sstVals[j], 2) + " °C"), ev);
      }, () => { hov.style("display", "none"); tip.hide(); });
    }

    if (play) {
      playing = true;
      const rescale = 600, draw = 1500;
      gy.transition().duration(rescale).ease(d3.easeCubicInOut).call(yAxis(y))
        .on("end", () => gy.select(".domain").remove());
      zero.transition().duration(rescale).ease(d3.easeCubicInOut).attr("y1", y(0)).attr("y2", y(0));
      gl.transition().duration(rescale).ease(d3.easeCubicInOut).attr("transform", `translate(0,${y(guess)})`);
      clip.transition().delay(rescale).duration(draw).ease(d3.easeCubicInOut).attr("width", plotW + 8);
      ann.transition().delay(rescale + draw - 100).duration(400).attr("opacity", 1)
        .on("end", () => { playing = false; drawn = true; });
    }
  }

  /** The guess line follows the slider live; show = false hides it (no guess was made). */
  function setGuess(v, show) {
    guess = v;
    showGuess = show;
    if (revealed || !svgSel || !geo) return;
    const mark = svgSel.select(".wc-guess-mark").attr("display", show ? null : "none")
      .attr("transform", `translate(0,${geo.y(v)})`);
    placeGuessLabel(mark.select("text").text(`Your guess: ${fmtGuess(v)}`));
    placeHint();
  }
  /**
   * The guess label sits on the orange line at the plot's left end, 6px above it. If it would cover
   * the 10-year line (or a note, or run off the top or bottom of the plot), it goes 16px below the line
   * instead; if both are blocked, it slides right along the line until one is clear.
   * Before Reveal there is no data line, so only the plot edges count.
   */
  function placeGuessLabel(t) {
    if (!geo || t.empty()) return;
    const { x, y, m, W, H } = geo, yg = y(guess), pad = 5;   // pad: half the line's width plus a little air
    t.attr("text-anchor", "start").attr("x", m.l + 8).attr("y", -6);
    const bb = t.node().getBBox();                            // relative to the line (y = 0)
    const spots = [-6, 16].map((ty) => ({ ty, top: yg + bb.y + ty + 6, bottom: yg + bb.y + bb.height + ty + 6 }));
    const notes = revealed && svgSel ? svgSel.selectAll(".wc-ann text").nodes().map((n) => n.getBBox()) : [];
    const avg = revealed && svgSel?.select(".wc-avg").node();
    const blocked = (x0, { top, bottom }) => {
      if (top < m.t - 12 || bottom > H - m.b - 2) return true;
      const x1 = x0 + bb.width;
      if (revealed) {
        const from = Math.max(1850, Math.floor(x.invert(x0 - pad))), to = Math.min(2014, Math.ceil(x.invert(x1 + pad)));
        for (let yr = from; yr <= to; yr++) {
          const yy = y(smooth[yr - y0]);
          if (yy > top - pad && yy < bottom + pad) return true;
        }
        if (avg) {
          const ya = +avg.getAttribute("y1");
          if (x1 > +avg.getAttribute("x1") && x0 < +avg.getAttribute("x2") && ya > top - 3 && ya < bottom + 3) return true;
        }
        if (notes.some((b) => x0 < b.x + b.width && b.x < x1 && top < b.y + b.height && b.y < bottom)) return true;
      }
      return false;
    };
    for (let x0 = m.l + 8; x0 + bb.width <= W - m.r - 4; x0 += 4) {
      const spot = spots.find((sp) => !blocked(x0, sp));
      if (spot) { t.attr("x", x0).attr("y", spot.ty); return; }
    }
  }
  /**
   * The hint sits mid-chart. When it would touch the guess line or its label, it moves to the side
   * of the line away from the label.
   */
  function placeHint() {
    if (!svgSel || !geo?.hintY) return;
    const hint = svgSel.select(".wc-hint").attr("y", geo.hintY);
    if (!showGuess) return;
    const yg = geo.y(guess), lab = svgSel.select(".wc-guess-mark text"), above = +lab.attr("y") < 0;
    const h = hint.node().getBBox(), l = lab.node().getBBox();
    const onLine = h.y < yg + 4 && h.y + h.height > yg - 4;
    const onLabel = h.x < l.x + l.width && l.x < h.x + h.width && h.y < yg + l.y + l.height && h.y + h.height > yg + l.y;
    if (onLine || onLabel) hint.attr("y", above ? yg + 30 : yg - 22);
  }
  /** "Try again": back to the empty chart (stops a Reveal that is still playing or waiting). */
  function reset() {
    io?.disconnect();
    io = null;
    waiting = false;
    svgSel?.selectAll("*").interrupt();
    revealed = drawn = playing = false;
    showGuess = true;
    render(false);
  }
  /** Step 3: emphasise the late rise (CSS transitions on the svg's class). */
  function setHighlight(on) {
    highlight = always || on;
    svgSel?.classed("is-highlight", highlight);
  }
  // Reveal plays when the chart is on screen (a copy under a step may still be below the fold)
  let waiting = false, io = null;
  function reveal() {
    if (revealed || waiting) return;
    const go = () => { revealed = true; render(true); };
    const r = el.getBoundingClientRect();
    if (r.height && r.top >= 0 && r.top + r.height * 0.6 <= window.innerHeight) return go();
    waiting = true;
    io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); io = null; waiting = false; go(); }
    }, { threshold: 0.6 });
    io.observe(el);
  }

  // Touch: a tap outside the chart clears its tooltip
  document.addEventListener("pointerdown", (ev) => {
    const hov = d3.select(el).select(".wc-hover");
    if (!el.contains(ev.target) && !hov.empty() && hov.style("display") !== "none") {
      hov.style("display", "none");
      tip.hide();
    }
  });
  return { render: () => render(false), setGuess, setHighlight, reveal, reset };
}

// ---------------------------------------------------------------------------
// Section 03 "More rain": a slider sets how much warmer than usual the ocean is (0 to +0.3 °C).
// Each number = the year-to-year slope from the JSON (% per °C) × the slider value; the illustration
// scales linearly with it.
//   03-1 illustration + numbers -> 03-2…03-4 the chain: every model year, water rising (evaporation)
//   -> held in the air (water vapor) -> falling as rain, one panel per scroll step (full width)
// ---------------------------------------------------------------------------

function initWarmWet(root, data, tip) {
  const S = data.summary;
  const slopes = { evspsbl: S.evspsbl.yty_pct_per_C, prw: S.prw.yty_pct_per_C, pr: S.pr.yty_pct_per_C };
  // Step 1's slider and the compact copy in step 2 stay in sync (every .wc-warm-input / .wc-warm-out in the section)
  const sliders = [...root.querySelectorAll(".wc-warm-input")], outs = [...root.querySelectorAll(".wc-warm-out")];
  const slider = sliders[0];
  const vMax = +slider.max;


  // Rain over the whole Earth in a year, 1985–2014 average, in km³ of water:
  // global-mean rain (mm/day; the baseline mean shifted by the recent-vs-baseline change) × Earth's area × days per year
  const prRecent = S.pr.baseline_mean * (1 + S.pr.long_term_pct / 100);
  const rainKm3 = (prRecent / 1000) * data.water_amount.earth_area_m2 * 365.25 / 1e9;
  const lake = data.water_amount.lake;
  // The % is rounded like the Rain number in the panel (one decimal); lake counts under 10 get one decimal,
  // with a trailing ".0" dropped ("6", "2.5"). The line is hidden at 0 °C.
  const lakesText = (v) => {
    const pct = slopes.pr * v, n = (rainKm3 * pct / 100) / lake.volume_km3;
    const N = n < 10 ? String(+n.toFixed(1)) : String(Math.round(n));
    return `${signed(pct, 1)}% rain worldwide ≈ ${N} ${N === "1" ? lake.name : lake.name + "s"} of extra rain in a year`;
  };

  // Illustration + numbers, wherever they appear (sticky, and under step 1 on narrow screens)
  const cycles = [...root.querySelectorAll(".wc-cycle-wrap")].map((wrap) => {
    const el = wrap.querySelector(".wc-cycle");
    const cycle = cycleVisual(el, vMax, slopes.pr), stats = statsPanel(wrap.querySelector(".wc-stats"), slopes);
    const lakesEl = wrap.querySelector(".wc-lakes");
    const c = { v: 0, set(v) { c.v = v; cycle.set(v); stats.set(v); lakesEl.hidden = !(v > 0); lakesEl.textContent = v > 0 ? lakesText(v) : ""; } };
    cycle.render();
    c.set(0);
    onResize(el, () => { cycle.render(); cycle.set(c.v); });
    return c;
  });

  const fmtC = (v) => (v > 0 ? `+${v.toFixed(2)}` : "0.00") + " °C";
  function setValue(v) {
    outs.forEach((o) => (o.textContent = fmtC(v)));
    sliders.forEach((s) => {
      if (+s.value !== v) s.value = String(v);
      s.setAttribute("aria-valuetext", v > 0 ? `${fmtC(v)} warmer than usual` : "a normal year");
      // red fill up to the thumb, and the value bubble that rides above it (CSS reads --f, 0 to 1)
      s.parentElement.style.setProperty("--f", String(v / vMax));
      const bubble = s.parentElement.querySelector(".wc-thumb-bubble");
      if (bubble) bubble.textContent = fmtC(v);
    });
    cycles.forEach((c) => c.set(v));
  }
  setValue(+slider.value);

  // The first touch ends the drag hints (text above the slider, pulsing/nudging thumb) for the rest of the visit
  const grab = () => root.classList.add("wc-slider-touched");
  sliders.forEach((s) => {
    ["pointerdown", "keydown", "touchstart"].forEach((t) => s.addEventListener(t, grab, { passive: true }));
    s.addEventListener("input", () => { grab(); setValue(+s.value); });
    // the value bubble shows while dragging (and on keyboard focus, in CSS)
    const track = s.parentElement;
    s.addEventListener("pointerdown", () => track.classList.add("is-dragging"));
    ["pointerup", "pointercancel"].forEach((t) => window.addEventListener(t, () => track.classList.remove("is-dragging")));
  });

  // Steps 2–4: the chain builds one panel per step (scrolling back up takes panels away again)
  const chainEl = root.querySelector(".wc-chain");
  if (!chainEl) return;
  const chain = chainPanels(chainEl, data, tip, vMax);
  const STEP_N = { "03-2": 1, "03-3": 2, "03-4": 3 };
  root.addEventListener("step:enter", (ev) => { const n = STEP_N[ev.detail.id]; if (n) chain.setStep(n); });
  // Narrow screens have no scroll build-up: the whole chain shows, stacked
  const narrow = window.matchMedia("(max-width: 799px)");
  if (narrow.matches) chain.setStep(3);
  narrow.addEventListener("change", (e) => { if (e.matches) chain.setStep(3); });
}

/** Evenly spread, repeatable pseudo-random numbers in [0, 1); each k is an independent sequence (x, y, size…). */
const SPREAD_STEP = [0.6180339887, 0.7548776662, 0.5698402910, 0.4142135624];
const spread = (i, k = 0) => ((i + 1) * SPREAD_STEP[k % 4] + 0.37 * k) % 1;

/**
 * The water cycle: ocean, rising water, vapor in the air, cloud, rain and a rain gauge.
 * set(v) scales everything linearly with v (°C warmer than usual, 0 to vMax); the changes are
 * exaggerated so they can be seen. Particles, drops and the water shimmer
 * move with CSS animations (switched off for reduced motion).
 */
function cycleVisual(el, vMax, rainSlope) {
  const VW = 600, VH = 340;
  const oceanColor = d3.interpolateLab("#3d85b5", "#14706e");      // blue -> a deeper teal
  const cloudFill = d3.interpolateLab("#e9e5f5", "#b3a8d6");       // the cloud gets darker / fuller
  const cloudLine = d3.interpolateLab("#6a4fb3", "#47318c");
  const G = { x: 556, w: 26, top: 182, bottom: 244 };              // rain gauge on the land
  const uid = ++chartId;
  let svg, ocean, glow, shimmer, parts, vapor, cloud, cloudBack, dropG, oceanLabel, gaugeWater, gaugeLabel;

  function render() {
    d3.select(el).selectAll("*").remove();
    svg = d3.select(el).append("svg").attr("class", "wc-svg wc-cycle-svg").attr("viewBox", `0 0 ${VW} ${VH}`)
      .attr("preserveAspectRatio", "xMidYMid meet")
      .attr("role", "img").attr("aria-label", "Illustration of the water cycle: water rises from the ocean into the air, " +
        "forms a cloud, and falls as rain on land, where a rain gauge collects it.");
    const defs = svg.append("defs");
    const gg = defs.append("linearGradient").attr("id", `wc-glow-${uid}`).attr("x1", 0).attr("x2", 0).attr("y1", 0).attr("y2", 1);
    gg.append("stop").attr("offset", 0).attr("stop-color", "#ffd29a").attr("stop-opacity", 0.6);
    gg.append("stop").attr("offset", 0.55).attr("stop-color", "#ffd29a").attr("stop-opacity", 0);

    const oceanPath = `M0,262 ${d3.range(0, 340, 40).map((x) => `Q${x + 10},254 ${x + 20},262 T${x + 40},262`).join(" ")} L340,340 L0,340 Z`;
    ocean = svg.append("path").attr("class", "wc-ocean").attr("d", oceanPath);
    glow = svg.append("path").attr("d", oceanPath).attr("fill", `url(#wc-glow-${uid})`).attr("opacity", 0);
    // Shimmer: short light streaks on the water surface
    shimmer = svg.append("g").attr("class", "wc-shimmer");
    shimmer.selectAll("line").data(d3.range(9)).join("line")
      .attr("x1", (i) => 18 + i * 34 + spread(i) * 12).attr("x2", (i) => 34 + i * 34 + spread(i) * 12)
      .attr("y1", (i) => 270 + spread(i, 1) * 18).attr("y2", (i) => 270 + spread(i, 1) * 18)
      .style("animation-delay", (i) => `${(-spread(i, 2) * 2.4).toFixed(2)}s`);
    svg.append("path").attr("class", "wc-land")
      .attr("d", "M318,340 L318,272 C360,246 430,236 520,240 C560,242 590,246 600,248 L600,340 Z");
    oceanLabel = svg.append("text").attr("class", "wc-ocean-label").attr("x", 160).attr("y", 312).attr("text-anchor", "middle");

    // Water vapor: faint dots in the air between the ocean and the cloud
    vapor = svg.append("g").selectAll("circle").data(d3.range(PARTS.vapor[1])).join("circle").attr("class", "wc-vapor")
      .attr("cx", (i) => 140 + spread(i) * 300)
      .attr("cy", (i) => 118 + spread(i, 1) * 104 + (spread(i) * 300 < 160 ? 20 : 0))
      .attr("r", (i) => 1.6 + spread(i, 2) * 1.4);
    // Rising water: droplets drift up from the ocean and fade (wrapper shows / hides; the circle animates)
    parts = svg.append("g").selectAll("g").data(d3.range(PARTS.rise[1])).join("g").attr("class", "wc-particle-wrap");
    parts.append("circle").attr("class", "wc-particle")
      .attr("cx", (i) => 16 + spread(i) * 290).attr("cy", (i) => 252 - spread(i, 1) * 70).attr("r", (i) => 2.2 + spread(i, 2) * 1.8)
      .style("animation-delay", (i) => `${(-spread(i, 3) * 3.2).toFixed(2)}s`)
      .style("animation-duration", (i) => `${(2.6 + spread(i, 2) * 1.4).toFixed(2)}s`);

    cloudBack = svg.append("g").attr("class", "wc-cloud wc-cloud-back").append("path").attr("d", CLOUD);
    cloud = svg.append("g").attr("class", "wc-cloud");
    cloud.append("path").attr("d", CLOUD);

    // Raindrops: fixed, spread-out positions; each falls on a loop (CSS), staggered
    dropG = svg.append("g").selectAll("g").data(d3.range(DROPS.max)).join("g")
      .attr("class", "wc-drop-wrap")
      .attr("transform", (i) => `translate(${372 + ((i * 47) % 29) / 29 * 150},${150 + ((i * 13) % 7) * 4})`);
    dropG.append("line").attr("class", "wc-drop").attr("y1", 0).attr("y2", 12)
      .style("animation-delay", (i) => `${(-((i * 0.37) % 1.2)).toFixed(2)}s`);

    // Rain gauge: a small cylinder with tick marks; its water level rises with the rain
    const g = svg.append("g").attr("class", "wc-gauge");
    gaugeWater = g.append("rect").attr("class", "wc-gauge-water").attr("x", G.x).attr("width", G.w);
    g.append("rect").attr("class", "wc-gauge-glass").attr("x", G.x).attr("y", G.top).attr("width", G.w)
      .attr("height", G.bottom - G.top).attr("rx", 4);
    g.append("ellipse").attr("class", "wc-gauge-rim").attr("cx", G.x + G.w / 2).attr("cy", G.top).attr("rx", G.w / 2).attr("ry", 3.5);
    g.selectAll(".wc-gauge-tick").data(d3.range(1, 5)).join("line").attr("class", "wc-gauge-tick")
      .attr("x1", G.x).attr("x2", G.x + 7)
      .attr("y1", (k) => G.bottom - k * (G.bottom - G.top) / 5).attr("y2", (k) => G.bottom - k * (G.bottom - G.top) / 5);
    gaugeLabel = g.append("text").attr("class", "wc-gauge-label").attr("x", G.x + G.w / 2).attr("y", G.top - 9).attr("text-anchor", "middle");
  }

  function set(v) {
    if (!svg) return;
    const t = Math.max(0, Math.min(1, v / vMax));                 // 0 = a normal year, 1 = the maximum
    ocean.attr("fill", oceanColor(t));
    glow.attr("opacity", 0.7 * t);
    shimmer.attr("opacity", 0.15 + 0.7 * t);
    // Labels stay at least ~15px on screen; drawn small, the ocean label wraps to stay inside the water
    const scale = Math.min(el.clientWidth / VW, el.clientHeight > 40 ? el.clientHeight / VH : Infinity) || 1;
    const lines = v > 0 ? [`Ocean: +${v.toFixed(2)} °C`, "warmer than usual"] : ["Ocean:", "a normal year"];
    const two = scale < 0.75;
    oceanLabel.attr("font-size", Math.max(16, 15 / scale)).text(null);
    (two ? lines : [lines.join(" ")]).forEach((s, i) =>
      oceanLabel.append("tspan").attr("x", 160).attr("dy", i ? "1.15em" : two ? "-0.5em" : 0).text(s));

    const count = ([a, b]) => Math.round(a + (b - a) * t);
    const nRise = count(PARTS.rise), nVapor = count(PARTS.vapor), nDrops = count([DROPS.min, DROPS.max]);
    parts.attr("visibility", (i) => (i < nRise ? null : "hidden"));
    vapor.attr("visibility", (i) => (i < nVapor ? null : "hidden"));
    dropG.attr("visibility", (i) => (i < nDrops ? null : "hidden"));

    const s = 1.9 * (1 + GROW.cloud * t);
    cloud.attr("transform", cloudAt(440, 96, s)).select("path").attr("fill", cloudFill(t)).attr("stroke", cloudLine(t));
    cloudBack.attr("fill", cloudFill(t)).attr("stroke", cloudLine(t));
    d3.select(cloudBack.node().parentNode).attr("transform", cloudAt(398, 108, s * 0.72)).attr("opacity", t);

    const level = (G.bottom - G.top) * (0.18 + 0.62 * t);           // exaggerated
    gaugeWater.attr("y", G.bottom - level).attr("height", level);
    gaugeLabel.attr("font-size", Math.max(14, 13 / scale)).text(v > 0 ? `${signed(rainSlope * v, 1)}%` : "0.0%");
  }
  return { render, set };
}

/** Three numbers next to the illustration: slope (% per °C, from the JSON) × v; grey at 0, red above. */
function statsPanel(el, slopes) {
  const keys = ["evspsbl", "prw", "pr"];
  el.innerHTML = keys.map((k) => `<div class="wc-stat-row"><dt><i style="background:${BYK[k].color}"></i>${PLAIN[k]}</dt>` +
    `<dd data-k="${k}"></dd></div>`).join("");
  function set(v) {
    keys.forEach((k) => {
      const dd = el.querySelector(`[data-k=${k}]`), val = slopes[k] * v;
      dd.textContent = v > 0 ? signed(val, 1) + "%" : "0.0%";
      dd.classList.toggle("is-up", v > 0);
      dd.classList.toggle("is-zero", !(v > 0));
    });
  }
  return { set };
}

/** Years when the ocean ran warmer than usual (y), and how many of them also had more of k than usual (x). */
function agreeCount(data, k = "pr") {
  const xs = data.sst.detrended, ys = data[k].detrended;
  const warm = xs.map((s, j) => j).filter((j) => xs[j] > 0);
  return { x: warm.filter((j) => ys[j] > 0).length, y: warm.length };
}

/**
 * Steps 2–4 of Section 03: three scatters in a row (water rising -> held in the air -> falling as rain).
 * One dot per model year: x = ocean temperature vs the 30 years around it (same scale on every panel),
 * y = that panel's variable vs the 30 years around it (% ; each panel fits its own data).
 * Dots are colored cooler (blue) -> warmer (red) years; hovering a dot highlights that year in all three.
 * setStep(n) shows panels 1..n (the rest are faint, empty placeholders); n = 3 also shows the closing text.
 */
function chainPanels(root, data, tip, warmest) {
  const years = data.years, y0 = years[0], S = data.summary;
  const xs = data.sst.detrended, xm = d3.max(xs, Math.abs) * 1.12;
  const color = d3.scaleLinear().domain([-0.8, -0.35, 0, 0.35, 0.8].map((f) => f * xm)).range(DIV).clamp(true);
  const panels = [...root.querySelectorAll(".wc-panel")];
  const strength = (r) => (r >= 0.9 ? "Very strong link" : r >= 0.6 ? "Strong link" : r >= 0.3 ? "Moderate link" : "Weak link");
  const fmtPct = (v) => (Math.abs(v) < 0.005 ? "0.00%" : signed(v, 2) + "%");
  let hover = null, n = 0;

  // Text under each panel (from the data JSON): link strength, and the change in the warmest years (slope × +0.3 °C)
  panels.forEach((p) => {
    const st = S[p.dataset.k];
    p.querySelector(".wc-panel-link").textContent = strength(st.yty_corr);
    p.querySelector(".wc-panel-warm").textContent = `Warmest years: about ${signed(st.yty_pct_per_C * warmest, 1)}% more`;
  });
  const agree = agreeCount(data, "pr");
  root.querySelectorAll(".wc-panel-agree").forEach((el) =>
    (el.textContent = `${agree.x} of ${agree.y} warmer-than-usual years got more rain than usual.`));

  function tipHtml(year) {
    const j = year - y0, v = (k) => data[k].detrended[j];
    return `<strong>${year}</strong>` +
      tipRow("Ocean", BYK.sst.color, `${Math.abs(v("sst")) < 0.005 ? "0.00" : signed(v("sst"), 2)} °C`) +
      tipRow("Rising", BYK.evspsbl.color, fmtPct(v("evspsbl"))) +
      tipRow("Held", BYK.prw.color, fmtPct(v("prw"))) +
      tipRow("Falling", BYK.pr.color, fmtPct(v("pr")));
  }
  let charts = [];
  function mark() {
    charts.forEach(({ dots }) => {
      dots.classed("is-hover", (d) => d.yr === hover).attr("r", (d) => (d.yr === hover ? 6.5 : 3.6));
      if (hover != null) dots.filter((d) => d.yr === hover).raise();
    });
  }
  function setHover(year, ev) {
    if (year === hover && year == null) return;
    hover = year;
    mark();
    if (year == null) tip.hide(); else tip.show(tipHtml(year), ev);
  }

  function render() {
    charts = panels.map((p) => {
      const k = p.dataset.k, el = p.querySelector(".wc-panel-chart");
      d3.select(el).selectAll("*").remove();
      const W = el.clientWidth, H = el.clientHeight;
      if (!W || !H) return { dots: d3.select(null) };
      const ys = data[k].detrended, ym = d3.max(ys, Math.abs) * 1.12, slope = S[k].yty_pct_per_C;
      const m = { t: 22, r: 10, b: 42, l: 40 };   // bottom leaves room for the x-axis title
      const x = d3.scaleLinear([-xm, xm], [m.l, W - m.r]), y = d3.scaleLinear([-ym, ym], [H - m.b, m.t]);
      const svg = d3.select(el).append("svg").attr("class", "wc-svg").attr("width", W).attr("height", H)
        .attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
        .attr("aria-label", `Scatter plot, one dot per model year: how much warmer than usual the ocean was vs ` +
          `${BYK[k].name.toLowerCase()}, more or less than usual. ${strength(S[k].yty_corr)}; the dots climb to the right.`);
      svg.append("g").attr("class", "wc-axis wc-grid").attr("transform", `translate(${m.l},0)`)
        .call(d3.axisLeft(y).ticks(H < 200 ? 4 : 5).tickSize(-(W - m.l - m.r)).tickPadding(5).tickFormat(pctTick))
        .call((g) => g.select(".domain").remove());
      svg.append("g").attr("class", "wc-axis").attr("transform", `translate(0,${H - m.b})`)
        .call(d3.axisBottom(x).ticks(W < 260 ? 3 : 5).tickFormat((d) => (d > 0 ? "+" : d < 0 ? MINUS : "") + Math.abs(d)).tickSizeOuter(0));
      // Axis titles: y names this panel's variable (top left); x under the ticks, the same on every panel
      svg.append("text").attr("class", "wc-axis-title wc-panel-ylabel").attr("x", m.l - 34).attr("y", 11)
        .text(`${BYK[k].name}: more or less than usual (%)`);
      svg.append("text").attr("class", "wc-axis-title wc-panel-xlabel").attr("x", m.l + (W - m.l - m.r) / 2).attr("y", H - 4)
        .attr("text-anchor", "middle").text("Ocean: warmer than usual (°C)");
      svg.append("line").attr("class", "wc-zero").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
      svg.append("line").attr("class", "wc-zero").attr("x1", x(0)).attr("x2", x(0)).attr("y1", m.t).attr("y2", H - m.b);
      const data_g = svg.append("g").attr("class", "wc-panel-data");
      const cid = `wc-clip-chain-${k}`;
      svg.append("clipPath").attr("id", cid).append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b);
      const mx = d3.mean(xs), my = d3.mean(ys);
      data_g.append("line").attr("class", "wc-fit").attr("clip-path", `url(#${cid})`)
        .attr("x1", x(-xm)).attr("y1", y(my + slope * (-xm - mx))).attr("x2", x(xm)).attr("y2", y(my + slope * (xm - mx)));
      const pts = years.map((yr, j) => ({ yr, px: x(xs[j]), py: y(ys[j]), c: color(xs[j]) }));
      const dots = data_g.append("g").selectAll("circle").data(pts).join("circle").attr("class", "wc-dot")
        .attr("cx", (d) => d.px).attr("cy", (d) => d.py).attr("r", 3.6).attr("fill", (d) => d.c);
      const delaunay = d3.Delaunay.from(pts, (d) => d.px, (d) => d.py);
      const overlay = svg.append("rect").attr("class", "wc-overlay")
        .attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b);
      bindHover(overlay, (ev) => {
        if (!p.classList.contains("is-on")) return;
        const [px, py] = d3.pointer(ev, svg.node()), q = pts[delaunay.find(px, py)];
        if (Math.hypot(q.px - px, q.py - py) > 22) setHover(null); else setHover(q.yr, ev);
      }, () => setHover(null));
      return { dots };
    });
    mark();
  }

  function setStep(nn) {
    n = nn;
    root.dataset.n = String(n);
    panels.forEach((p) => p.classList.toggle("is-on", +p.dataset.n <= n));
    root.querySelectorAll(".wc-chain-arrow").forEach((a) => a.classList.toggle("is-on", +a.dataset.n <= n));
    root.querySelectorAll(".wc-chain-text [data-n]").forEach((s) => {
      s.classList.toggle("is-on", +s.dataset.n <= n);
      s.classList.toggle("is-now", +s.dataset.n === n);
    });
    root.classList.toggle("is-done", n >= 3);
    if (hover != null) setHover(null);
  }

  render();
  panels.forEach((p) => onResize(p.querySelector(".wc-panel-chart"), render));
  setStep(1);
  return { render, setStep };
}

export async function initWaterCycle({ oceanSky, warmWet, url = "data/water_cycle.json" } = {}) {
  let data;
  try {
    data = await d3.json(url);
  } catch (err) {
    console.error("water-cycle: could not load", url, err);
    [oceanSky, warmWet].forEach((s) => s?.querySelectorAll(".sticky-visual, .sticky-fig").forEach((p) => {
      p.textContent = "This chart could not load its data.";
    }));
    return;
  }
  const tip = makeTip();
  if (oceanSky) initOceanSky(oceanSky, data, tip);
  if (warmWet) initWarmWet(warmWet, data, tip);
  // A step that became active while the data was loading still updates its visual
  const s = document.querySelector(".sticky-step.is-active");
  s?.dispatchEvent(new CustomEvent("step:enter", { bubbles: true, detail: { id: s.dataset.step, step: s } }));
}
