/*
 * Ocean → rain transition before Section 04 (css/ocean-rain.css).
 *
 * Scroll-scrubbed: every visual is a pure function of scroll progress p (0 → 1)
 * through the tall container. Nothing moves on its own (stage, progress and
 * redraws: js/scroll-scene.js). Scrolling back up plays it backward.
 *
 * Story: deep ocean fills the screen → the sea drains to a band at the bottom while
 * the sky opens → vapor rises into clouds → the clouds rain → everything fades out
 * to the page background (transparent canvas), so the next section starts seamlessly.
 */

import { createScrollScene, ease, lerp, mixRgb, mulberry32, seg, windowOpacity } from "./scroll-scene.js";

// --------------------------------------------------
// Settings
// --------------------------------------------------

const NAVY = [12, 47, 74];          // #0c2f4a
const STORM = [195, 208, 217];      // #c3d0d9
const SEA_TOP = "#2f6f9f";
const SEA_BOTTOM = "#0c2f4a";
const CLOUD = [120, 138, 152];
const CLOUD_Y = 52;                 // px: low enough that the puffs aren't cut off at the top
const RAIN = "rgba(31,95,143,0.55)";
const RAIN_STATIC_P = 0.72;         // reduced motion: the frame with full clouds and rain


// --------------------------------------------------
// Setup
// --------------------------------------------------

export function initOceanRain(section) {
  const captions = [...section.querySelectorAll(".scene-caption")];

  // Particles: created once (fewer on small screens). x is a share of the width.
  const small = innerWidth < 600;
  const rand = mulberry32(2014);
  const vapor = Array.from({ length: small ? 30 : 60 }, () => ({
    x: rand(),
    s: lerp(0.28, 0.6, rand())               // when this puff starts rising
  }));
  const drops = Array.from({ length: small ? 120 : 220 }, () => ({
    x: rand(),
    phase: rand(),
    len: 9 + rand() * 7
  }));

  // ---------- captions ----------
  function setCaptions(p) {
    const o = [windowOpacity(p, 0.25, 0.55), windowOpacity(p, 0.58, 0.85)];
    captions.forEach((el, i) => { el.style.opacity = o[i].toFixed(3); });
  }

  // ---------- drawing ----------
  function draw(ctx, p, W, H, still) {

    const d = ease(seg(p, 0.1, 0.45));                 // drain: 0 = all ocean, 1 = sky open
    const level = lerp(-20, H * 0.8, d);                 // sea surface y
    const skyAlpha = 1 - ease(seg(p, 0.8, 1));           // sky fades into the page
    const seaAlpha = 1 - ease(seg(p, 0.85, 1));          // and so does the sea band
    const fadeOut = 1 - seg(p, 0.85, 1);

    // Ease in from the previous (light) section: the navy rises from the bottom edge.
    const rise = still ? 1 : ease(seg(p, 0, 0.08));
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, H * (1 - rise), W, H * rise);
    ctx.clip();

    // a. sky
    ctx.globalAlpha = skyAlpha;
    ctx.fillStyle = `rgb(${mixRgb(NAVY, STORM, d).join(",")})`;
    ctx.fillRect(0, 0, W, H);

    // b. sea: a static wave whose phase depends on p only
    const surface = x => level + Math.sin(x / 38 + p * 6) * 5 + Math.sin(x / 17 - p * 4) * 2;
    ctx.globalAlpha = seaAlpha;
    const grad = ctx.createLinearGradient(0, Math.max(0, level), 0, H);
    grad.addColorStop(0, SEA_TOP);
    grad.addColorStop(1, SEA_BOTTOM);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W + 4; x += 4) ctx.lineTo(x, surface(x));
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x <= W + 4; x += 4) ctx[x ? "lineTo" : "moveTo"](x, surface(x));
    ctx.stroke();
    ctx.globalAlpha = 1;

    // c. vapor: each puff rises from the sea to the clouds over its own window
    if (p > 0.28 && p < 0.8) {
      vapor.forEach((v, i) => {
        const u = seg(p, v.s, v.s + 0.18);
        if (u <= 0 || u >= 1) return;
        const x = v.x * W + Math.sin(u * 6 + i) * 6;
        const y = lerp(level, 60, u);
        ctx.fillStyle = `rgba(255,255,255,${(0.5 * (1 - u)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, lerp(3, 8, u), 0, 2 * Math.PI);
        ctx.fill();
      });
    }

    // d. clouds: six puffy clouds across the top
    const c = ease(seg(p, 0.35, 0.65)) * fadeOut;
    if (c > 0) {
      const r = 22 + 16 * ease(seg(p, 0.35, 0.65));
      ctx.fillStyle = `rgba(${CLOUD.join(",")},${(0.75 * c).toFixed(3)})`;
      for (let k = 0; k < 6; k++) {
        const cx = ((k + 0.5) / 6) * W;
        ctx.beginPath();
        [[-1.4, 0.25], [-0.7, -0.2], [0, -0.45], [0.7, -0.2], [1.4, 0.25]].forEach(([dx, dy]) => {
          ctx.moveTo(cx + dx * r + r, CLOUD_Y + dy * r);
          ctx.arc(cx + dx * r, CLOUD_Y + dy * r, r, 0, 2 * Math.PI);
        });
        ctx.fill();
      }
    }

    // e. rain: drops move only as p changes
    const strength = seg(p, 0.55, 0.7) * (1 - seg(p, 0.85, 0.95));
    const n = Math.round(drops.length * strength);
    if (n > 0) {
      ctx.lineCap = "round";
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = RAIN;
      const splashes = [];
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const dr = drops[i];
        const x = dr.x * W;
        const y = 60 + ((p * 6 + dr.phase) % 1) * (level - 60);
        if (surface(x) - y < 6) { splashes.push([x, surface(x)]); continue; }
        ctx.moveTo(x - dr.len * 0.25, y - dr.len);
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.beginPath();
      for (const [x, y] of splashes) {
        ctx.moveTo(x - 5, y);
        ctx.ellipse(x, y, 5, 2, 0, Math.PI, 2 * Math.PI);     // a small dome on the surface
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  createScrollScene(section, { draw, onProgress: setCaptions, stillP: RAIN_STATIC_P });
}
