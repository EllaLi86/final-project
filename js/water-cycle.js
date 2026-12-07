/*
 * Sections 02 "More water in the air" and 03 "More rain", as sticky scrollytelling
 * (layout, active step, dots: js/sticky-steps.js). Every visual sizes itself from its container's
 * clientWidth / clientHeight and redraws on resize; the sticky visual changes on each step's "step:enter".
 *
 * Every number shown on the page comes from data/water_cycle.json, written by
 *   python3 data-prep/water_cycle.py export CACHE_DIR
 * (MIROC6 historical r5i1p1f1, global annual means, 1850–2014).
 *
 *   initWaterCycle({ oceanSky: <section#ocean-sky>, warmWet: <section#warm-wet>, modal: <.wc-modal> })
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
const PLAIN = { evspsbl: "Evaporation", prw: "Water in the air", pr: "Rain" };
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
//   -> 02-3 the late rise (the "speeds up" marker and the red end of the line are highlighted)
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
  const LATE = 1980;   // "Ocean warming speeds up"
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
    const m = { t: 34, r: narrow ? 14 : 124, b: 36, l: 56 };
    const x = d3.scaleLinear([1850, 2014], [m.l, W - m.r]);
    // After Reveal: fitted to the data with a little room (about −3% to +8.6%), stretched only to keep a guess in view
    const postDomain = fitDomain(showGuess ? [...vals, guess] : vals, 0.03, false);
    const y = d3.scaleLinear(revealed ? postDomain : preDomain, [H - m.b, m.t]);
    const yFrom = d3.scaleLinear(preDomain, [H - m.b, m.t]);
    const plotW = W - m.l - m.r;
    geo = { y };

    d3.select(el).selectAll("*").remove();
    const svg = svgSel = d3.select(el).append("svg").attr("class", "wc-svg").attr("width", W).attr("height", H)
      .attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img").classed("is-highlight", highlight)
      .attr("aria-label", revealed
        ? `Line chart, 1850 to 2014: water in the air rises as the ocean warms, faster after ${LATE}, to ` +
          `${actual.toFixed(1)}% above the 1850s by 1985–2014.` + (showGuess ? ` Your guess, ${fmtGuess(guess)}, is a dashed line.` : "")
        : "Empty chart of water in the air, 1850 to 2014. A dashed line shows your guess.");
    const gid = `wc-grad-vapor-${uid}`, cid = `wc-clip-vapor-${uid}`;
    const grad = svg.append("defs").append("linearGradient").attr("id", gid)
      .attr("gradientUnits", "userSpaceOnUse").attr("x1", x(1850)).attr("x2", x(2014)).attr("y1", 0).attr("y2", 0);
    sstSmooth.forEach((v, j) => grad.append("stop").attr("offset", j / (years.length - 1)).attr("stop-color", tColor(v)));
    const clip = svg.append("clipPath").attr("id", cid).append("rect")
      .attr("x", m.l - 4).attr("y", 0).attr("height", H).attr("width", drawn ? plotW + 8 : 0);

    // Step 3: a light band behind the years after the speed-up (only once the answer is out: it hints at the shape)
    if (revealed) svg.append("rect").attr("class", "wc-late-band").attr("x", x(LATE)).attr("width", x(2014) - x(LATE))
      .attr("y", m.t).attr("height", H - m.t - m.b);
    svg.append("text").attr("class", "wc-chart-label").attr("x", m.l).attr("y", 16)
      .text(narrow ? "Water in the air vs the 1850s" : "Water in the air: change since the 1850s");
    const yAxis = (s) => d3.axisLeft(s).ticks(H < 300 ? 4 : 5).tickSize(-plotW).tickPadding(8).tickFormat(pctTick);
    const gy = svg.append("g").attr("class", "wc-axis wc-grid").attr("transform", `translate(${m.l},0)`)
      .call(yAxis(play ? yFrom : y)).call((g) => g.select(".domain").remove());
    const zero = svg.append("line").attr("class", "wc-zero").attr("x1", m.l).attr("x2", W - m.r)
      .attr("y1", (play ? yFrom : y)(0)).attr("y2", (play ? yFrom : y)(0));
    svg.append("g").attr("class", "wc-axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(narrow ? 4 : 8).tickFormat(d3.format("d")).tickSizeOuter(0));

    const g = svg.append("g").attr("clip-path", `url(#${cid})`);
    if (revealed) {
      const line = d3.line().x((_, j) => x(years[j])).y((d) => y(d));
      const lateLine = d3.line().x((_, j) => x(years[j + LATE - y0])).y((d) => y(d));
      g.append("path").attr("class", "wc-yearly").attr("d", line(vals));
      g.append("path").attr("class", "wc-smooth").attr("stroke", `url(#${gid})`).attr("d", line(smooth));
      g.append("path").attr("class", "wc-smooth-late").attr("stroke", `url(#${gid})`)
        .attr("d", lateLine(smooth.slice(LATE - y0)));
    }

    // The reader's guess: a dashed line that follows the slider, and stays after Reveal
    const gl = svg.append("g").attr("class", "wc-guess-mark").attr("display", showGuess ? null : "none")
      .attr("transform", `translate(0,${(play ? yFrom : y)(guess)})`);
    gl.append("line").attr("x1", m.l).attr("x2", W - m.r);
    // Wide: label in the right margin at the line's end. Narrow: above the line at the left.
    const gText = gl.append("text").attr("x", narrow ? m.l + 8 : W - m.r + 8).attr("y", narrow ? -7 : 5)
      .text(`Your guess: ${fmtGuess(guess)}`);

    // Before Reveal: a faint hint in the middle of the empty chart (moved off the guess line when they meet)
    if (!revealed) {
      svg.append("text").attr("class", "wc-hint").attr("x", m.l + plotW / 2).attr("text-anchor", "middle")
        .text("Drag the slider to place your guess.");
      geo.hintY = m.t + (H - m.t - m.b) / 2;
      placeHint();
    }

    // Notes, shown once the line is in: warming speeds up around 1980; the 1985–2014 average
    const ann = svg.append("g").attr("class", "wc-ann").attr("opacity", drawn ? 1 : 0);
    if (revealed) {
      const xa = x(LATE), ya = y(smooth[LATE - y0]);
      let ty = narrow ? m.t + 54 : m.t + 20;
      // keep the label off the guess line when the guess sits near the top
      if (showGuess && Math.abs(y(guess) - (ty - 6)) < 16) ty = y(guess) + 26;
      const speed = ann.append("g").attr("class", "wc-ann-speed");
      speed.append("line").attr("class", "wc-leader").attr("x1", xa).attr("x2", xa).attr("y1", ty - 14).attr("y2", ya - 8);
      const t1 = speed.append("text").attr("x", xa - 6).attr("y", ty - 2).attr("text-anchor", "end");
      if (narrow) {
        t1.append("tspan").text("Ocean warming");
        t1.append("tspan").attr("x", xa - 6).attr("dy", "1.2em").text("speeds up");
      } else t1.text("Ocean warming speeds up");

      const yv = y(actual);
      ann.append("line").attr("class", "wc-avg").attr("x1", x(1985)).attr("x2", x(2014)).attr("y1", yv).attr("y2", yv);
      const big = `+${actual.toFixed(1)}% today`;
      if (!narrow) {
        const t = ann.append("text").attr("x", x(2014) + 8).attr("y", yv + 5);
        t.append("tspan").attr("class", "wc-ann-big").text(big);
        t.append("tspan").attr("x", x(2014) + 8).attr("dy", "1.35em").text("1985–2014 average");
        // Small clouds: the 1850s sky and a fuller one today (skipped where the guess label sits)
        const yStart = y(smooth[0]), yEnd = y(smooth[smooth.length - 1]);
        if (!showGuess || Math.abs(y(guess) - yStart) > 44)
          ann.append("g").attr("class", "wc-cloud is-then")
            .attr("transform", cloudAt(x(1850) + 22, Math.max(m.t + 10, yStart - 26), 0.3)).append("path").attr("d", CLOUD);
        ann.append("g").attr("class", "wc-cloud is-now")
          .attr("transform", cloudAt(x(2014) - 28, Math.max(m.t + 12, yEnd - 34), 0.42)).append("path").attr("d", CLOUD);
      } else {
        ann.append("line").attr("class", "wc-leader").attr("x1", x(2014) - 2).attr("x2", x(2014) - 2)
          .attr("y1", m.t + 22).attr("y2", yv - 3);
        const t = ann.append("text").attr("x", x(2014)).attr("y", m.t + 2).attr("text-anchor", "end");
        t.append("tspan").attr("class", "wc-ann-big").text(big);
        t.append("tspan").attr("x", x(2014)).attr("dy", "1.2em").text("1985–2014 average");
      }

      // The gap between the guess and the answer: a bracket at the right edge, labelled in points
      // Wide: the bracket stands just right of the plot (left of the two labels), its label between them in the margin
      // when there's room (two lines); otherwise, and on narrow charts, the label sits inside the plot, left of the bracket.
      if (showGuess) {
        const diff = +(guess - actual).toFixed(1), y1 = y(guess);
        const xb = narrow ? x(2014) - 10 : x(2014) + 3, mid = (y1 + yv) / 2;
        const gap = ann.insert("g", ":first-child").attr("class", "wc-gap");   // under the labels (their halo covers it)
        if (Math.abs(y1 - yv) > 6) {
          const tick = narrow ? 6 : -5;
          gap.append("path").attr("d", `M${xb + tick},${y1} H${xb} V${yv} H${xb + tick}`);
        }
        const words = diff === 0 ? ["Spot on!"] : [`${Math.abs(diff).toFixed(1)} points`, `too ${diff > 0 ? "high" : "low"}`];
        const t = gap.append("text");
        if (!narrow && Math.abs(y1 - yv) > 70) {
          t.attr("x", xb + 8).attr("y", mid - 3);
          words.forEach((w, i) => t.append("tspan").attr("x", xb + 8).attr("dy", i ? "1.2em" : 0).text(w));
        } else {
          t.attr("x", xb - 8).attr("y", mid + 5).attr("text-anchor", "end").text(words.join(" "));
        }
      }

      // Keep the guess label clear of the answer's notes
      const yg = y(guess);
      if (!narrow) {
        if (yg > yv - 32 && yg < yv + 44) gText.attr("y", (yg <= yv ? yv - 30 : yv + 48) - yg);
      } else if (showGuess) {
        const hit = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        const b0 = gText.node().getBBox(), box = { ...b0, y: b0.y + yg };
        if (ann.selectAll("text").nodes().some((t) => hit(box, t.getBBox()))) gText.attr("y", 18);
      }
    }
    // Labels in the right margin never run past the chart's edge (shifted left into the plot if they would)
    for (const t of [...ann.selectAll("text").nodes(), gText.node()]) {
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
    mark.select("text").text(`Your guess: ${fmtGuess(v)}`);
    placeHint();
  }
  /** The hint sits mid-chart, nudged above or below the guess line when the two would overlap. */
  function placeHint() {
    if (!svgSel || !geo?.hintY) return;
    const yg = geo.y(guess), hy = geo.hintY;
    const yy = !showGuess || Math.abs(yg - hy) > 26 ? hy : yg > hy ? yg - 22 : yg + 30;
    svgSel.select(".wc-hint").attr("y", yy);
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
//   03-1 illustration + numbers -> 03-2 the evidence: every model year, rain vs ocean (+ "See the data" modal)
// If the slider is untouched when step 2 is reached, it glides to the maximum.
// ---------------------------------------------------------------------------
const BAND = 0.03;   // step 2 scatter: years within ±0.03 °C of the slider light up

function initWarmWet(root, data, tip, modal) {
  const S = data.summary;
  const slopes = { evspsbl: S.evspsbl.yty_pct_per_C, prw: S.prw.yty_pct_per_C, pr: S.pr.yty_pct_per_C };
  // Step 1's slider and the compact copy in step 2 stay in sync (every .wc-warm-input / .wc-warm-out in the section)
  const sliders = [...root.querySelectorAll(".wc-warm-input")], outs = [...root.querySelectorAll(".wc-warm-out")];
  const slider = sliders[0];
  const vMax = +slider.max;

  // Step 2's statistic: of the years when the ocean ran warmer than usual, how many also got more rain than usual
  const agree = agreeCount(data);
  root.querySelectorAll(".wc-agree-n").forEach((el) => (el.textContent = `${agree.x} of ${agree.y}`));
  root.querySelectorAll(".wc-agree-line").forEach((el) =>
    (el.textContent = "years when the ocean ran warmer than usual also got more rain than usual."));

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
  // Step 2: every model year, rain vs ocean (sticky, and under step 2 on narrow screens)
  const scatters = [...root.querySelectorAll(".wc-rain-scatter")].map((el) => {
    const sc = rainScatter(el, data, tip, vMax);
    sc.render();
    onResize(el, sc.render);
    return sc;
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
    scatters.forEach((sc) => sc.set(v));
  }
  setValue(+slider.value);

  // The reader's own changes (drag, keys) win over the automatic glide
  let touched = false, stopGlide = null;
  // The first touch also ends the drag hints (text above each slider, pulsing/nudging thumb) for the rest of the visit
  const grab = () => {
    touched = true; stopGlide?.(); stopGlide = null;
    root.classList.add("wc-slider-touched");
  };
  sliders.forEach((s) => {
    ["pointerdown", "keydown", "touchstart"].forEach((t) => s.addEventListener(t, grab, { passive: true }));
    s.addEventListener("input", () => { grab(); setValue(+s.value); });
    // the value bubble shows while dragging (and on keyboard focus, in CSS)
    const track = s.parentElement;
    s.addEventListener("pointerdown", () => track.classList.add("is-dragging"));
    ["pointerup", "pointercancel"].forEach((t) => window.addEventListener(t, () => track.classList.remove("is-dragging")));
  });

  // Steps drive the sticky visual; reaching step 2 with the slider untouched glides it to the maximum (~2 s)
  const layers = [...root.querySelectorAll(".sticky-layer")];
  root.addEventListener("step:enter", (ev) => {
    const id = ev.detail.id;
    layers.forEach((l) => l.classList.toggle("is-on", l.dataset.layer === (id === "03-2" ? "scatter" : "cycle")));
    if (id !== "03-2" || touched || stopGlide || +slider.value >= vMax) return;
    stopGlide = glide(+slider.value, vMax, (v) => setValue(Math.round(v * 100) / 100), () => (stopGlide = null));
  });

  // "See the data behind this": scatter plots in a modal
  const btn = root.querySelector(".wc-data-btn");
  const scatEl = modal.querySelector(".wc-scatters");
  let scat = null, lastFocus = null;
  const focusables = () => [...modal.querySelectorAll("button, [href], [tabindex]:not([tabindex='-1'])")];
  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    document.documentElement.classList.remove("wc-modal-open");
    tip.hide();
    lastFocus?.focus();
  };
  btn.addEventListener("click", () => {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.documentElement.classList.add("wc-modal-open");
    if (!scat) scat = scatterSet(scatEl, data, tip);
    scat.render();
    modal.querySelector(".wc-modal-close").focus();
  });
  modal.addEventListener("click", (ev) => { if (ev.target.closest("[data-close]")) close(); });
  document.addEventListener("keydown", (ev) => {
    if (modal.hidden) return;
    if (ev.key === "Escape") { ev.preventDefault(); close(); return; }
    if (ev.key === "Tab") {                           // keep focus inside the dialog
      const f = focusables(), first = f[0], last = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    }
  });
  onResize(scatEl, () => { if (!modal.hidden) scat?.render(); });
}

/** Animate a value from a to b over ~2 s (instantly with reduced motion). Returns a stop function. */
function glide(a, b, step, done, ms = 2000) {
  if (reduceMotion()) { step(b); done?.(); return () => {}; }
  let raf = 0;
  const t0 = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    step(a + (b - a) * d3.easeCubicInOut(t));
    if (t < 1) raf = requestAnimationFrame(tick); else done?.();
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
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

/** Years when the ocean ran warmer than usual (y), and how many of them also got more rain than usual (x). */
function agreeCount(data) {
  const xs = data.sst.detrended, ys = data.pr.detrended;
  const warm = xs.map((s, j) => j).filter((j) => xs[j] > 0);
  return { x: warm.filter((j) => ys[j] > 0).length, y: warm.length };
}

/**
 * Step 2: one dot per model year, how much warmer than usual the ocean was vs how much more rain fell,
 * with the year-to-year trend line (slope from the JSON). The band around the slider value lights up.
 */
function rainScatter(el, data, tip, vMax) {
  const years = data.years;
  const xs = data.sst.detrended, ys = data.pr.detrended;
  const slope = data.summary.pr.yty_pct_per_C, mx = d3.mean(xs), my = d3.mean(ys);
  const xm = d3.max(xs, Math.abs) * 1.08, ym = d3.max(ys, Math.abs) * 1.12;
  const agree = agreeCount(data);
  let v = 0, geo = null;
  function render() {
    const { W, H } = boxSize(el, (w) => Math.round(Math.min(360, w * 0.8)));
    if (!W) return;
    const m = { t: 30, r: 14, b: 50, l: 54 };
    const x = d3.scaleLinear([-xm, xm], [m.l, W - m.r]), y = d3.scaleLinear([-ym, ym], [H - m.b, m.t]);
    d3.select(el).selectAll("*").remove();
    const svg = d3.select(el).append("svg").attr("class", "wc-svg").attr("width", W).attr("height", H)
      .attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
      .attr("aria-label", "Scatter plot, one dot per model year from 1850 to 2014: the warmer than usual the ocean ran, " +
        "the more rain fell than usual. The dots climb to the right.");
    svg.append("g").attr("class", "wc-axis wc-grid").attr("transform", `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickPadding(6).tickFormat(pctTick))
      .call((g) => g.select(".domain").remove());
    svg.append("g").attr("class", "wc-axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(W < 420 ? 4 : 7).tickFormat((d) => (d > 0 ? "+" : d < 0 ? MINUS : "") + Math.abs(d)).tickSizeOuter(0));
    svg.append("text").attr("class", "wc-axis-title").attr("x", m.l + (W - m.l - m.r) / 2).attr("y", H - 8)
      .attr("text-anchor", "middle").text("Ocean: warmer than usual (°C)");
    svg.append("text").attr("class", "wc-axis-title").attr("x", m.l).attr("y", 16).text("Rain: more than usual (%)");
    svg.append("line").attr("class", "wc-zero").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
    svg.append("line").attr("class", "wc-zero").attr("x1", x(0)).attr("x2", x(0)).attr("y1", m.t).attr("y2", H - m.b);
    // Top-right quarter: warmer ocean and more rain, lightly shaded and labelled with its count
    svg.append("rect").attr("class", "wc-quad").attr("x", x(0)).attr("y", m.t).attr("width", W - m.r - x(0)).attr("height", y(0) - m.t);
    const band = svg.append("rect").attr("class", "wc-band").attr("y", m.t).attr("height", H - m.t - m.b);
    const bandLabel = svg.append("text").attr("class", "wc-band-label").attr("y", m.t + 14).attr("text-anchor", "middle");
    svg.append("line").attr("class", "wc-fit")
      .attr("x1", x(-xm)).attr("y1", y(my + slope * (-xm - mx))).attr("x2", x(xm)).attr("y2", y(my + slope * (xm - mx)));
    const pts = years.map((yr, j) => ({ yr, s: xs[j], r: ys[j], px: x(xs[j]), py: y(ys[j]) }));
    const dots = svg.append("g").selectAll("circle").data(pts).join("circle").attr("class", "wc-rain-dot")
      .attr("cx", (d) => d.px).attr("cy", (d) => d.py).attr("r", 4);
    // The quarter's label: top-right corner of the shaded area, on a light background, above the dots
    // (two lines when the quarter is too narrow for one)
    const qg = svg.append("g").attr("class", "wc-quad-label");
    const qbg = qg.append("rect").attr("rx", 4);
    const qx = W - m.r - 8, ql = qg.append("text").attr("x", qx).attr("y", m.t + 16).attr("text-anchor", "end")
      .text(`Warmer ocean, more rain (${agree.x} years)`);
    const room = qx - x(0) - 8;
    const lines = (ls) => { ql.text(null); ls.forEach((t, i) => ql.append("tspan").attr("x", qx).attr("dy", i ? "1.2em" : 0).text(t)); };
    if (ql.node().getComputedTextLength() > room) lines(["Warmer ocean, more rain", `(${agree.x} years)`]);
    if (ql.node().getBBox().width > room) lines(["Warmer ocean,", "more rain", `(${agree.x} years)`]);
    const qb = ql.node().getBBox();
    qbg.attr("x", qb.x - 5).attr("y", qb.y - 3).attr("width", qb.width + 10).attr("height", qb.height + 6);
    const qBox = { x: qb.x - 5, y: qb.y - 3, width: qb.width + 10, height: qb.height + 6 };
    const delaunay = d3.Delaunay.from(pts, (d) => d.px, (d) => d.py);
    const overlay = svg.append("rect").attr("class", "wc-overlay")
      .attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b);
    bindHover(overlay, (ev) => {
      const [px, py] = d3.pointer(ev, svg.node()), p = pts[delaunay.find(px, py)];
      if (Math.hypot(p.px - px, p.py - py) > 24) { tip.hide(); return; }
      const ocean = p.s >= 0 ? `${signed(p.s, 2)} °C warmer than usual` : `${MINUS}${Math.abs(p.s).toFixed(2)} °C (cooler than usual)`;
      const rain = p.r >= 0 ? `${signed(p.r, 2)}% more than usual` : `${MINUS}${Math.abs(p.r).toFixed(2)}% (less than usual)`;
      tip.show(`<strong>${p.yr}</strong>` + tipRow("Ocean", BYK.sst.color, ocean) + tipRow("Rain", BYK.pr.color, rain), ev);
    }, () => tip.hide());
    geo = { x, band, bandLabel, dots, W, H, m, qBox };
    set(v);
  }
  function set(nv) {
    v = nv;
    if (!geo) return;
    const { x, band, bandLabel, dots, W, H, m, qBox } = geo;
    band.attr("x", x(v - BAND)).attr("width", x(v + BAND) - x(v - BAND));
    bandLabel.attr("x", Math.min(W - m.r - 50, Math.max(m.l + 50, x(v)))).attr("y", m.t + 14)
      .text(v > 0 ? `Slider: +${v.toFixed(2)} °C` : "Slider: 0.00 °C");
    // At the top of the band unless it would run into the quarter's label; then at the bottom of the band
    const b = bandLabel.node().getBBox();
    const hit = b.x < qBox.x + qBox.width && qBox.x < b.x + b.width && b.y < qBox.y + qBox.height && qBox.y < b.y + b.height;
    if (hit) bandLabel.attr("y", H - m.b - 8);
    dots.classed("is-lit", (d) => Math.abs(d.s - v) <= BAND + 1e-9)
      .attr("r", (d) => (Math.abs(d.s - v) <= BAND + 1e-9 ? 5.5 : 4));
    dots.filter((d) => Math.abs(d.s - v) <= BAND + 1e-9).raise();
  }
  return { render, set };
}

/** Three scatters (detrended ocean temperature vs each variable) with a linked highlight. */
function scatterSet(scatEl, data, tip) {
  const years = data.years, y0 = years[0], S = data.summary;
  const det = Object.fromEntries(VARS.map((v) => [v.k, data[v.k].detrended]));
  const ks = ["evspsbl", "prw", "pr"];
  const xs = det.sst;
  const xm = d3.max(xs, Math.abs) * 1.12;
  // Evaporation and rain share a y-range so their match is visible; water vapor has its own
  const ymShared = d3.max([...det.evspsbl, ...det.pr], Math.abs) * 1.12;
  const ymFor = { evspsbl: ymShared, pr: ymShared, prw: d3.max(det.prw, Math.abs) * 1.12 };
  const color = d3.scaleLinear().domain([-0.8, -0.35, 0, 0.35, 0.8].map((f) => f * xm)).range(DIV).clamp(true);
  let charts = [], hover = null;

  function tipHtml(year) {
    const j = year - y0;
    return `<strong>${year}</strong><span class="wc-tip-sub">vs the 30 years around it</span>` +
      VARS.map((v) => tipRow(v.name, v.color, signed(det[v.k][j], 2) + (v.unit === "°C" ? " °C" : "%"))).join("");
  }
  function setHover(year, ev) {
    if (year === hover && year == null) return;
    hover = year;
    mark();
    if (year == null) tip.hide(); else tip.show(tipHtml(year), ev);
  }

  function render() {
    scatEl.innerHTML = "";
    const stacked = window.matchMedia("(max-width: 760px)").matches;
    charts = ks.map((k) => {
      const v = BYK[k], s = S[k];
      const cell = d3.select(scatEl).append("figure").attr("class", "wc-scatter");
      const head = cell.append("figcaption");
      head.append("span").attr("class", "wc-scatter-title")
        .html(`<i style="background:${v.color}"></i>${v.name} <small>(% vs 30-yr avg)</small>`);
      head.append("span").attr("class", "wc-stat")
        .text(`r = ${s.yty_corr.toFixed(2)} · ${signed(s.yty_pct_per_C, 1)}% per °C`);
      const W = cell.node().clientWidth;
      // Side by side: fit the modal's height; stacked (phones): a comfortable square-ish size
      const avail = scatEl.clientHeight - head.node().offsetHeight - 8;
      const H = Math.round(stacked ? Math.min(320, W * 0.85) : Math.max(200, Math.min(avail, W * 1.05)));
      const m = { t: 10, r: 12, b: 50, l: 48 };
      const x = d3.scaleLinear([-xm, xm], [m.l, W - m.r]);
      const y = d3.scaleLinear([-ymFor[k], ymFor[k]], [H - m.b, m.t]);
      const svg = cell.append("svg").attr("class", "wc-svg").attr("width", W).attr("height", H)
        .attr("viewBox", `0 0 ${W} ${H}`).attr("role", "img")
        .attr("aria-label", `Scatter plot, one dot per year: ocean temperature vs ${v.name.toLowerCase()}, ` +
          `both compared with the surrounding 30 years. Correlation ${s.yty_corr.toFixed(2)}.`);
      const cid = `wc-clip-sc-${k}`;
      svg.append("clipPath").attr("id", cid).append("rect")
        .attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b);
      svg.append("g").attr("class", "wc-axis wc-grid").attr("transform", `translate(${m.l},0)`)
        .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickPadding(6))
        .call((g) => g.select(".domain").remove());
      svg.append("g").attr("class", "wc-axis").attr("transform", `translate(0,${H - m.b})`)
        .call(d3.axisBottom(x).ticks(W < 300 ? 3 : 5).tickSizeOuter(0));
      svg.append("text").attr("class", "wc-axis-title").attr("x", (m.l + W - m.r) / 2).attr("y", H - 8)
        .attr("text-anchor", "middle").text("Ocean temp. vs 30-yr avg (°C)");
      svg.append("line").attr("class", "wc-zero").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
      svg.append("line").attr("class", "wc-zero").attr("x1", x(0)).attr("x2", x(0)).attr("y1", m.t).attr("y2", H - m.b);
      // Fitted line: the JSON slope through the mean point
      const ys = det[k], mx = d3.mean(xs), my = d3.mean(ys), slope = s.yty_pct_per_C;
      svg.append("line").attr("class", "wc-fit").attr("clip-path", `url(#${cid})`)
        .attr("x1", x(-xm)).attr("y1", y(my + slope * (-xm - mx)))
        .attr("x2", x(xm)).attr("y2", y(my + slope * (xm - mx)));
      const pts = years.map((yr, j) => ({ yr, px: x(xs[j]), py: y(ys[j]), c: color(xs[j]) }));
      const dots = svg.append("g").selectAll("circle").data(pts).join("circle").attr("class", "wc-dot")
        .attr("cx", (d) => d.px).attr("cy", (d) => d.py).attr("r", 4).attr("fill", (d) => d.c);
      const delaunay = d3.Delaunay.from(pts, (d) => d.px, (d) => d.py);
      const overlay = svg.append("rect").attr("class", "wc-overlay")
        .attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b);
      bindHover(overlay, (ev) => {
        const [px, py] = d3.pointer(ev, svg.node());
        const p = pts[delaunay.find(px, py)];
        if (Math.hypot(p.px - px, p.py - py) > 28) setHover(null);
        else setHover(p.yr, ev);
      }, () => setHover(null));
      return { dots };
    });
    mark();
  }
  function mark() {
    charts.forEach(({ dots }) => {
      dots.classed("is-hover", (d) => d.yr === hover).attr("r", (d) => (d.yr === hover ? 7 : 4));
      if (hover != null) dots.filter((d) => d.yr === hover).raise();
    });
  }
  return { render };
}

export async function initWaterCycle({ oceanSky, warmWet, modal, url = "data/water_cycle.json" } = {}) {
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
  if (warmWet) initWarmWet(warmWet, data, tip, modal);
  // A step that became active while the data was loading still updates its visual
  const s = document.querySelector(".sticky-step.is-active");
  s?.dispatchEvent(new CustomEvent("step:enter", { bubbles: true, detail: { id: s.dataset.step, step: s } }));
}
