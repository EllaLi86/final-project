/*
 * Hero rain + flood. Decorative only: no data is loaded.
 *
 * One canvas over the hero draws:
 *   - rain: thin slanted streaks falling through the whole first screen (behind the text),
 *     light on the left (1850) side and gradually heavier toward the right (2014) side
 *   - water: a wavy band inside the stripes' rectangle that slowly fills and drains (idle),
 *     or rises over the whole bar to reveal the hint (when the button is pressed)
 */

// --------------------------------------------------
// Settings
// --------------------------------------------------

const RAIN_NEAR = "rgba(31,95,143,0.30)";                  // 1.2px streaks
const RAIN_FAR = "rgba(31,95,143,0.18)";                   // 0.8px "far" rain, about 30% of drops
const FAR_SHARE = 0.3;
const WATER = [31, 95, 143];
const ALPHA_IDLE = 0.45, ALPHA_OPEN = 0.92;
const WAVE_AMP = 2, WAVE_LEN = 18, WAVE_SPEED = 0.004;   // px, px, radians per ms
const IDLE_MIN = 0.35, IDLE_MAX = 0.55, IDLE_PERIOD = 16000; // share of bar height, share, ms
const STATIC_LEVEL = 0.3;                                  // reduced motion: share of bar height
const OVERFLOW = 30;                                       // open: px of water above the bar
const EASE = 0.05;                                         // per frame: ~95% of the way in 1 s
const DRIZZLE = 0.12;                                      // rain multiplier while open
const TRIES = 14;                                          // attempts per frame: ~6 drops kept on average
const SPLASH_FRAMES = 15;
const SLANT = 0.22;                                        // horizontal px per vertical px
const RADIUS = 7;                                          // stripes' corner radius

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");


// --------------------------------------------------
// Setup
// --------------------------------------------------

export function initHeroRain({ hero, stripes, byline, button, hint, curtain, hintText }) {
  const canvas = document.createElement("canvas");
  canvas.className = "hero-rain";
  canvas.setAttribute("aria-hidden", "true");
  hero.prepend(canvas);
  const ctx = canvas.getContext("2d");

  const state = {
    open: false,
    level: 0,                 // water height above the stripes' bottom edge, px
    alpha: ALPHA_IDLE,
    rain: 1,                  // 1 = normal, DRIZZLE = light drizzle
    drops: [],
    splashes: [],
    geo: null,
    visible: true,
    running: false,
    t0: performance.now(),
    fade: null                // reduced motion: { from, to, start }
  };

  // ---------- geometry (in hero coordinates) ----------
  function measure() {
    const dpr = devicePixelRatio || 1;
    const h = hero.getBoundingClientRect();
    canvas.width = Math.round(h.width * dpr);
    canvas.height = Math.round(h.height * dpr);
    // (CSS sizes it with inset: 0; this only sets the sharp backing store)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const s = stripes.getBoundingClientRect(), b = byline.getBoundingClientRect();
    state.geo = {
      w: h.width, h: h.height,
      left: s.left - h.left, right: s.right - h.left,
      top: s.top - h.top, bottom: s.bottom - h.top,
      barH: s.height,
      bylineBottom: b.bottom - h.top,
      cap: innerWidth < 600 ? 150 : 400,
      tries: innerWidth < 600 ? 6 : TRIES
    };
    if (!state.level) state.level = idleLevel(performance.now());
    draw(performance.now());
  }

  // ---------- water level ----------
  const idleLevel = t => {
    const { barH } = state.geo;
    if (reducedMotion.matches) return barH * STATIC_LEVEL;
    const k = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / IDLE_PERIOD);
    return barH * (IDLE_MIN + (IDLE_MAX - IDLE_MIN) * k);
  };
  // Open: cover the bar plus OVERFLOW px, but never reach the byline.
  const openLevel = () => {
    const g = state.geo;
    return g.barH + Math.max(0, Math.min(OVERFLOW, g.top - g.bylineBottom - 10));
  };
  const targetLevel = t => (state.open ? openLevel() : idleLevel(t));

  const surfaceAt = (x, t) => {
    const { bottom, left } = state.geo;
    const wave = reducedMotion.matches ? 0 : WAVE_AMP * Math.sin(((x - left) / WAVE_LEN) * 2 * Math.PI + t * WAVE_SPEED);
    return bottom - state.level + wave;
  };

  // ---------- rain ----------
  // Visual only: across the full screen width, keep a drop with probability
  // 0.08 + 0.92 * (x / width)^1.6, so the rain is light on the left and heavier on the right.
  // x is where the slanted drop crosses the middle of the hero, so the weighting holds
  // top to bottom even on narrow screens.
  function spawn() {
    const g = state.geo, drift = SLANT * g.h;
    for (let k = 0; k < g.tries && state.drops.length < g.cap; k++) {
      const xEnd = Math.random() * (g.w + drift);     // where it reaches the bottom
      const xMid = Math.min(1, Math.max(0, (xEnd - drift / 2) / g.w));
      if (Math.random() > (0.08 + 0.92 * xMid ** 1.6) * state.rain) continue;
      const y = -40 * Math.random();                    // just above the top of the screen
      const far = Math.random() < FAR_SHARE;
      state.drops.push({
        x: xEnd - SLANT * (g.h - y),                    // start up and to the left
        y,
        vy: 6 + Math.random() * 5,                      // 6–11 px per frame
        len: 10 + Math.random() * 12,                   // 10–22 px
        far
      });
    }
  }

  function step(t) {
    const g = state.geo;
    state.level += (targetLevel(t) - state.level) * EASE;
    state.alpha += ((state.open ? ALPHA_OPEN : ALPHA_IDLE) - state.alpha) * EASE;
    state.rain += ((state.open ? DRIZZLE : 1) - state.rain) * EASE;

    spawn();
    state.drops = state.drops.filter(d => {
      d.y += d.vy;
      d.x += d.vy * SLANT;
      // Over the stripes: stop at the water. Elsewhere: fall off the bottom of the hero.
      const inBar = d.x >= g.left && d.x <= g.right;
      const floor = inBar ? surfaceAt(d.x, t) : g.h;
      if (d.y < floor) return true;
      if (inBar) state.splashes.push({ x: d.x, y: floor, age: 0 });
      return false;
    });
    state.splashes = state.splashes.filter(s => ++s.age < SPLASH_FRAMES);
  }

  // ---------- drawing ----------
  function draw(t) {
    const g = state.geo;
    if (!g) return;
    ctx.clearRect(0, 0, g.w, g.h);

    // Water: clipped to the stripes' columns, rounded at the bottom like the bar.
    const surfTop = g.bottom - state.level - WAVE_AMP;
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(g.left, surfTop - 2, g.right - g.left, g.bottom - surfTop + 2, [0, 0, RADIUS, RADIUS]);
    else ctx.rect(g.left, surfTop - 2, g.right - g.left, g.bottom - surfTop + 2);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(g.left, g.bottom);
    for (let x = g.left; x <= g.right + 2; x += 2) ctx.lineTo(x, surfaceAt(x, t));
    ctx.lineTo(g.right, g.bottom);
    ctx.closePath();
    ctx.fillStyle = `rgba(${WATER.join(",")},${state.alpha.toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    if (reducedMotion.matches) return;           // no falling rain

    // Two passes: thin, faint "far" rain, then the nearer streaks.
    ctx.lineCap = "round";
    [[true, 0.8, RAIN_FAR], [false, 1.2, RAIN_NEAR]].forEach(([far, width, color]) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      for (const d of state.drops) {
        if (d.far !== far) continue;
        ctx.moveTo(d.x - d.len * SLANT, d.y - d.len);
        ctx.lineTo(d.x, d.y);
      }
      ctx.stroke();
    });

    ctx.lineWidth = 1.2;

    for (const s of state.splashes) {
      const k = s.age / SPLASH_FRAMES, rx = 2 + 5 * k;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, rx, rx * 0.4, 0, Math.PI, 2 * Math.PI);
      ctx.strokeStyle = `rgba(31,95,143,${(0.6 * (1 - k)).toFixed(3)})`;
      ctx.stroke();
    }
  }

  // ---------- one animation loop ----------
  function frame(t) {
    if (!state.running) return;
    if (reducedMotion.matches) {
      // No motion: the level jumps, and only the water's opacity fades.
      state.level = targetLevel(t);
      const f = state.fade;
      const target = state.open ? ALPHA_OPEN : ALPHA_IDLE;
      if (f) {
        const k = Math.min(1, (t - f.start) / 400);
        state.alpha = f.from + (f.to - f.from) * k;
        if (k >= 1) state.fade = null;
      } else {
        state.alpha = target;
      }
      state.drops.length = 0;
      state.splashes.length = 0;
      draw(t);
      if (!state.fade) { state.running = false; return; }   // static: stop until something changes
    } else {
      step(t);
      draw(t);
    }
    requestAnimationFrame(frame);
  }

  function start() {
    if (state.running || !state.visible || document.hidden || !state.geo) return;
    state.running = true;
    requestAnimationFrame(frame);
  }
  const stop = () => { state.running = false; };

  new IntersectionObserver(([e]) => {
    state.visible = e.isIntersecting;
    state.visible ? start() : stop();
  }).observe(hero);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  reducedMotion.addEventListener("change", () => { stop(); start(); });
  addEventListener("resize", measure);
  const ro = new ResizeObserver(measure);           // hero or stripe bar changes size
  ro.observe(hero);
  ro.observe(stripes);
  document.fonts?.ready.then(measure);
  measure();
  start();

  // ---------- the flood reveal ----------
  function setOpen(open) {
    if (open === state.open) return;
    state.open = open;
    if (open) hint.textContent = hintText;           // added on open so aria-live announces it
    curtain.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", String(open));
    button.textContent = open ? "Put it back" : "What's behind it?";
    if (reducedMotion.matches) {
      state.fade = { from: state.alpha, to: open ? ALPHA_OPEN : ALPHA_IDLE, start: performance.now() };
    }
    start();
  }

  // Take the hint out of the reading order once it has faded out.
  hint.addEventListener("transitionend", () => {
    if (!state.open) hint.textContent = "";
  });

  return { setOpen, isOpen: () => state.open };
}
