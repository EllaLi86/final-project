/*
 * Shared code for the scroll-scrubbed transitions (js/ocean-rain.js, js/land-ocean.js).
 *
 * A tall section with a sticky stage (canvas + captions, css/scroll-scene.css).
 * Every frame is a pure function of scroll progress p (0 → 1) through the section:
 * no animation loop, one draw per scroll frame, and only when p changed.
 * Scrolling back up plays it backward.
 */

// --------------------------------------------------
// Math helpers
// --------------------------------------------------

export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
export const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export const lerp = (a, b, t) => a + (b - a) * t;
export const mixRgb = (a, b, t) => a.map((v, i) => Math.round(lerp(v, b[i], t)));
export const rgb = c => `rgb(${c.join(",")})`;
export const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

// Sub-progress of p between a and b (0 before a, 1 after b)
export const seg = (p, a, b) => clamp((p - a) / (b - a));

// Fades in over .05 after a and out over .05 before b (for captions)
export const windowOpacity = (p, a, b) => Math.min(seg(p, a, a + 0.05), 1 - seg(p, b - 0.05, b));

// Seeded random, so particles and buildings are the same every time
export function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");


// --------------------------------------------------
// The scene: stage, canvas, progress, redraws
// --------------------------------------------------

/**
 * @param section  the tall section (contains .scene-stage > canvas.scene-canvas)
 * @param draw     (ctx, p, W, H, still) => void; still = the reduced-motion frame
 * @param onProgress  (p) => void, e.g. caption opacity (not called for the still frame)
 * @param stillP   the progress shown as a static frame under reduced motion
 */
export function createScrollScene(section, { draw, onProgress = () => {}, stillP = 0.5 }) {
  const stage = section.querySelector(".scene-stage");
  const canvas = section.querySelector(".scene-canvas");
  const ctx = canvas.getContext("2d");

  let W = 0, H = 0, stickTop = 0, lastP = -1, near = false, queued = false;

  function resize() {
    const dpr = devicePixelRatio || 1;
    W = stage.clientWidth;
    H = stage.clientHeight;
    stickTop = parseFloat(getComputedStyle(stage).top) || 0;   // the nav's height
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    lastP = -1;                              // force a redraw at the new size
    update();
  }

  // 0 when the stage starts sticking under the nav, 1 when it is about to scroll away
  function progress() {
    const r = section.getBoundingClientRect();
    return clamp((stickTop - r.top) / Math.max(1, r.height - H));
  }

  function render(p, still) {
    if (!W) return;
    ctx.clearRect(0, 0, W, H);
    draw(ctx, p, W, H, still);
  }

  function update() {
    queued = false;
    if (reducedMotion.matches) {
      if (lastP !== stillP) render(stillP, true);
      lastP = stillP;
      return;
    }
    const p = progress();
    if (p === lastP) return;
    lastP = p;
    render(p, false);
    onProgress(p);
  }

  const schedule = () => {
    if (near && !queued) {
      queued = true;
      requestAnimationFrame(update);
    }
  };

  // Only work while the scene is on (or near) the screen.
  new IntersectionObserver(([e]) => {
    near = e.isIntersecting;
    if (near) schedule();
  }, { rootMargin: "100px 0px" }).observe(section);

  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", resize);
  new ResizeObserver(resize).observe(stage);
  reducedMotion.addEventListener("change", () => {
    lastP = -1;
    if (reducedMotion.matches) section.querySelectorAll(".scene-caption").forEach(el => { el.style.opacity = ""; });
    resize();
  });

  resize();
}
