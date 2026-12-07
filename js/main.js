
/*
 * Page shell: warming background, thermometer rail, stripes, and scroll events.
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
// Page color gradient
// --------------------------------------------------

const PAGE = [
  { t: 0, bg: "#d5e8f2", ink: "#10222e" },
  { t: 0.25, bg: "#e6efe9", ink: "#14262c" },
  { t: 0.5, bg: "#f5e3b9", ink: "#2a2216" },
  { t: 0.75, bg: "#f3b57f", ink: "#35190f" },
  { t: 1, bg: "#e98162", ink: "#3a0f0a" }
];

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
    hintText: "Hint: it's our oceans"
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
// Sticky top nav height -> --nav-h, so the hero fills
// exactly the rest of the first screen
// --------------------------------------------------

const storyNav = document.querySelector(".story-nav");

if (storyNav) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      "--nav-h",
      `${storyNav.offsetHeight}px`
    );
  }).observe(storyNav);
}


// --------------------------------------------------
// Thermometer rail navigation
// --------------------------------------------------

const sections = [
  ...document.querySelectorAll("section[data-nav]")
];

const rail = document.querySelector(".rail");

const ticks = sections.map((sec, i) => {
  const a = document.createElement("a");

  a.className = "tick";
  a.href = `#${sec.id}`;

  a.style.top =
    `${(i / Math.max(1, sections.length - 1)) * 100}%`;

  a.setAttribute(
    "aria-label",
    `Jump to ${sec.dataset.nav}`
  );

  a.innerHTML = `<span>${sec.dataset.nav}</span>`;

  rail?.appendChild(a);

  return a;
});

const tickObserver = new IntersectionObserver(es => {
  es.forEach(e => {
    if (e.isIntersecting) {
      ticks.forEach((t, i) => {
        t.classList.toggle(
          "is-active",
          sections[i] === e.target
        );
      });
    }
  });
}, {
  rootMargin: "-45% 0px -45% 0px"
});

sections.forEach(s => tickObserver.observe(s));


// --------------------------------------------------
// Scroll progress: page color, rail fill, and events
// --------------------------------------------------

const root = document.documentElement;
const cover = document.querySelector("#rail-cover");
const topFill = document.querySelector("#topbar-fill");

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

  root.style.setProperty(
    "--bg",
    rgb(sample(PAGE, p, "bg"))
  );

  root.style.setProperty(
    "--ink",
    rgb(sample(PAGE, p, "ink"))
  );

  if (cover) {
    cover.style.height = `${(1 - p) * 100}%`;
  }

  if (topFill) {
    topFill.style.width = `${p * 100}%`;
  }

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

// Land + sea dashboard (globe, Region A chart, A-vs-B comparison)
initDashboard().catch(err => console.warn("Dashboard not loaded:", err));

// Scroll-drawn global-mean SST line
import { initGlobalLine } from "./global-line.js";
d3.json("data/sst_meta.json")
  .then(meta => initGlobalLine(document.querySelector("#global-viz"), meta))
  .catch(err => console.warn("Global line chart not loaded:", err));
