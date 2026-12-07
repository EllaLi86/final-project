
/*
 * Page shell: warming background, section nav bar, stripes, and scroll events.
 *
 * Teammates: add your module below, e.g.
 *   import { initLand } from "./js/land.js";
 *   initLand(document.querySelector("#land-viz"), await d3.json("./data/land.json"));
 *
 * Run with a local server (python3 -m http.server).
 * ES modules don't work from file://.
 */

// --------------------------------------------------
// Imports
// --------------------------------------------------

import { initClimatePanels } from "./climate-panels.js";
import { initDashboard } from "./dashboard.js";
import { initHeroRain } from "./hero-rain.js";
import { initNav } from "./nav.js";
import { initOceanRain } from "./ocean-rain.js";
import { initLandOcean } from "./land-ocean.js";
import "./impact-chain.js";


// --------------------------------------------------
// Color helpers
// --------------------------------------------------

const hex = h =>
  [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

const mix = (a, b, t) =>
  a.map((v, i) => Math.round(v + (b[i] - v) * t));

const clamp = (v, lo = 0, hi = 1) =>
  Math.max(lo, Math.min(hi, v));

function sample(stops, t, key) {
  if (t <= stops[0].t) {
    return hex(stops[0][key]);
  }

  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i].t) {
      const a = stops[i - 1];
      const b = stops[i];

      return mix(
        hex(a[key]),
        hex(b[key]),
        (t - a.t) / (b.t - a.t)
      );
    }
  }

  return hex(stops.at(-1)[key]);
}

const rgb = c => `rgb(${c.join(",")})`;


// --------------------------------------------------
// Stripe colors
// --------------------------------------------------

const STRIPE_RAMP = [
  { t: 0, c: "#2b6a99" },
  { t: 0.35, c: "#9cc5dc" },
  { t: 0.5, c: "#f1ede2" },
  { t: 0.75, c: "#f0a56b" },
  { t: 1, c: "#c8321f" }
];


// --------------------------------------------------
// Warming stripes
// PLACEHOLDER: synthetic temperature curve.
// Replace with real global-mean data when ready.
// --------------------------------------------------

const years = d3.range(1850, 2015);

const series = years.map(y => {
  const b = (y - 1850) / 164;

  return (
    -0.3 +
    0.2 * b +
    1.1 * b ** 4 +
    0.12 * Math.sin(y * 1.7) +
    0.08 * Math.sin(y * 0.6)
  );
});

const [lo, hi] = d3.extent(series);
const stripes = document.querySelector("#stripes");

if (stripes) {
  series.forEach((v, i) => {
    const s = document.createElement("i");

    s.style.cssText =
      `--i:${i};background:${rgb(
        sample(STRIPE_RAMP, (v - lo) / (hi - lo), "c")
      )}`;

    stripes.appendChild(s);
  });
}


// --------------------------------------------------
// Hero: rain over the stripes; the button floods the
// bar to reveal the hint (js/hero-rain.js)
// --------------------------------------------------

const curtain = document.querySelector("#curtain");
const curtainBtn = document.querySelector("#curtain-btn");
const hint = document.querySelector("#hero-hint");
let curtainTouched = false;

if (curtain && curtainBtn && hint && stripes) {
  const flood = initHeroRain({
    hero: document.querySelector("#intro"),
    stripes,
    byline: document.querySelector("#intro .byline"),
    button: curtainBtn,
    hint,
    curtain,
    hintText: "The answer may lie in our oceans."
  });

  curtainBtn.addEventListener("click", () => {
    curtainTouched = true;
    flood.setOpen(!flood.isOpen());
  });

  // Auto-reveal: if the reader scrolls down out of the hero without
  // clicking, flood the bar while it is still on screen.
  const heroObserver = new IntersectionObserver(([e]) => {
    if (
      !curtainTouched &&
      e.intersectionRatio < 0.6 &&
      e.boundingClientRect.top < 0
    ) {
      curtainTouched = true;
      flood.setOpen(true);
      heroObserver.disconnect();
    }
  }, {
    threshold: [0.6]
  });

  heroObserver.observe(document.querySelector("#intro"));
}


// --------------------------------------------------
// Section nav: the sticky top bar with a trail of drops
// (js/nav.js). Its height -> --nav-h, so the hero and the
// dashboard fill exactly the rest of the screen.
// --------------------------------------------------

const trail = document.querySelector(".trail");
const nav = trail ? initNav(trail) : null;

if (trail) {
  const setNavHeight = () =>
    document.documentElement.style.setProperty(
      "--nav-h",
      `${trail.offsetHeight}px`
    );

  new ResizeObserver(setNavHeight).observe(trail);
  addEventListener("resize", setNavHeight);
  setNavHeight();
}


// --------------------------------------------------
// Scroll progress: page color, nav trail line, and events
// --------------------------------------------------

const root = document.documentElement;

const scrollies = [
  ...document.querySelectorAll(".scrolly")
];

const last = new Map();
let queued = false;

function frame() {
  queued = false;

  const p = clamp(
    scrollY / Math.max(1, root.scrollHeight - innerHeight)
  );

  const colors = pageColors();

  root.style.setProperty("--bg", rgb(colors.bg));
  root.style.setProperty("--ink", rgb(colors.ink));

  nav?.setProgress(p);

  // Fade out the hero's "Scroll to explore" cue once the reader starts scrolling.
  root.classList.toggle("is-scrolled", scrollY > 40);

  scrollies.forEach(el => {
    const r = el.getBoundingClientRect();

    const progress = clamp(
      -r.top / Math.max(1, r.height - innerHeight)
    );

    if (last.get(el) !== progress) {
      last.set(el, progress);

      // Listen with:
      // window.addEventListener("scrolly:progress", e => e.detail.progress)

      window.dispatchEvent(
        new CustomEvent("scrolly:progress", {
          detail: {
            id: el.id,
            progress
          }
        })
      );
    }
  });
}

// --------------------------------------------------
// Page colors, anchored to sections
// Each element with data-bg / data-ink sets the page colors while it
// crosses the middle of the screen. Near the next anchor's top the
// colors blend (from 35% of a screen before it to 15% after it).
// Elements without colors (the transitions) are skipped.
// --------------------------------------------------

const BLEND_BEFORE = 0.35;           // share of the viewport height
const BLEND_AFTER = 0.15;

const smoothstep = t => t * t * (3 - 2 * t);

const anchors = [...document.querySelectorAll("[data-bg]")].map(el => ({
  el,
  bg: hex(el.dataset.bg),
  ink: hex(el.dataset.ink || "#10222e"),
  top: 0
}));

// Page positions: measured on resize and layout changes, not on every scroll
function measureAnchors() {
  anchors.forEach(a => {
    a.top = a.el.getBoundingClientRect().top + scrollY;
  });
  schedule();
}

function pageColors() {
  if (!anchors.length) return { bg: hex("#d5e8f2"), ink: hex("#10222e") };
  const y = scrollY + innerHeight / 2;               // the probe: middle of the screen

  // Inside a blend zone around an anchor's top?
  for (let k = 1; k < anchors.length; k++) {
    const start = anchors[k].top - BLEND_BEFORE * innerHeight;
    const end = anchors[k].top + BLEND_AFTER * innerHeight;
    if (y >= start && y < end) {
      const t = smoothstep((y - start) / (end - start));
      const a = anchors[k - 1], b = anchors[k];
      return { bg: mix(a.bg, b.bg, t), ink: mix(a.ink, b.ink, t) };
    }
  }

  // Otherwise: the last anchor whose top is above the probe
  let i = 0;
  anchors.forEach((a, k) => { if (a.top <= y) i = k; });
  return anchors[i];
}

new ResizeObserver(measureAnchors).observe(document.body);
addEventListener("resize", measureAnchors);

const schedule = () => {
  if (!queued) {
    queued = true;
    requestAnimationFrame(frame);
  }
};

addEventListener("scroll", schedule, {
  passive: true
});

addEventListener("resize", schedule);

anchors.forEach(a => { a.top = a.el.getBoundingClientRect().top + scrollY; });   // first measurement
frame();


// --------------------------------------------------
// Text steps beside sticky graphs
// --------------------------------------------------

const steps = document.querySelectorAll(".step");

const stepObserver = new IntersectionObserver(es => {
  es.forEach(e => {
    if (!e.isIntersecting) return;

    steps.forEach(s => {
      s.classList.toggle(
        "is-active",
        s === e.target
      );
    });

    // Listen with:
    // window.addEventListener("step-change", e => e.detail.step)

    window.dispatchEvent(
      new CustomEvent("step-change", {
        detail: {
          id: e.target.closest(".scrolly")?.id,
          step: Number(e.target.dataset.step)
        }
      })
    );
  });
}, {
  rootMargin: "-50% 0px -50% 0px"
});

steps.forEach(s => stepObserver.observe(s));


// --------------------------------------------------
// Temperature, El Niño, and precipitation panels
// Requires data/extras.json
// --------------------------------------------------

const climateContainer = document.querySelector("#precip-viz");

if (climateContainer) {
  d3.json("data/extras.json")
    .then(data => {
      initClimatePanels(climateContainer, data);
    })
    .catch(err => {
      console.warn(
        "Climate panels not loaded:",
        err
      );
    });
}


// --------------------------------------------------
// Teammate modules
// Add other imports at the top and initialize them here.
// --------------------------------------------------

// Land → ocean transition before Section 02 (coastline pan, scroll-scrubbed, decorative)
const landOcean = document.querySelector(".land-ocean-transition");
if (landOcean) initLandOcean(landOcean);

// Ocean → rain transition before Section 04 (scroll-scrubbed, decorative)
const oceanRain = document.querySelector(".ocean-rain-transition");
if (oceanRain) initOceanRain(oceanRain);

// 04 takeaway: fade the cause-and-effect chain in once it's on screen
// (same .ic / .is-in reveal as css/impact-chain.css)
const takeawayChain = document.querySelector(".takeaway-chain");
if (takeawayChain) {
  const chainObserver = new IntersectionObserver(([e]) => {
    if (e.isIntersecting) {
      takeawayChain.classList.add("is-in");
      chainObserver.disconnect();
    }
  }, { threshold: 0.25 });
  chainObserver.observe(takeawayChain);
}

// Land + sea dashboard (globe, Region A chart, A-vs-B comparison)
initDashboard().catch(err => console.warn("Dashboard not loaded:", err));

// Scroll-drawn global-mean SST line
import { initGlobalLine } from "./global-line.js";
if (document.querySelector("#global-viz")) d3.json("data/sst_meta.json")
  .then(meta => initGlobalLine(document.querySelector("#global-viz"), meta))
  .catch(err => console.warn("Global line chart not loaded:", err));
